import {
  Body,
  Controller,
  DynamicModule,
  Get,
  Header,
  HttpException,
  HttpCode,
  Inject,
  Module,
  Param,
  Post,
  Req,
  ServiceUnavailableException,
  BadRequestException,
  ConflictException,
} from "@nestjs/common";
import type { IncomingMessage } from "node:http";
import { Pool } from "pg";
import type { AcceptedOfferSource } from "./contracts";
import { parseContractObject } from "./operations-assignment-authority";
import { HandoffJournal } from "./handoff-journal";
import {
  ContractHttpAdmission,
  handoffBinding,
  rev,
  uuid,
  type HttpAdmission,
  type HttpRegistration,
  type ContractHttpGrantAuthority,
} from "./cross-service-wire";
export interface ContractOwnerReads {
  replacement(
    ctx: HttpAdmission,
    input: unknown,
    key: string,
  ): Promise<unknown>;
  completion(
    ctx: HttpAdmission,
    id: string,
    revision: number,
  ): Promise<unknown>;
  membership(
    ctx: HttpAdmission,
    id: string,
    revision: number,
  ): Promise<unknown>;
}
export class DeniedContractOwnerReads implements ContractOwnerReads {
  async replacement(): Promise<never> {
    return this.deny();
  }
  async completion(): Promise<never> {
    return this.deny();
  }
  async membership(): Promise<never> {
    return this.deny();
  }
  private deny(): never {
    throw new ServiceUnavailableException({
      code: "OWNER_AUTHORITY_UNAVAILABLE",
    });
  }
}
export type CrossServiceOptions = Readonly<{
  audience: string;
  registrations: readonly HttpRegistration[];
  grants: ContractHttpGrantAuthority;
  source: AcceptedOfferSource;
  owners?: ContractOwnerReads;
}>;
type Dependencies = {
  pool: Pool;
  admission?: ContractHttpAdmission;
  journal: HandoffJournal;
  owners: ContractOwnerReads;
  current: () => void;
};
const token = Symbol("CrossServiceContracts");
function header(req: IncomingMessage, name: string) {
  const values = [];
  for (let i = 0; i < req.rawHeaders.length; i += 2)
    if (req.rawHeaders[i].toLowerCase() === name)
      values.push(req.rawHeaders[i + 1]);
  if (values.length !== 1)
    throw new BadRequestException({ code: "CONTRACT_REQUEST_INVALID" });
  return values[0];
}
function strictBody(req: IncomingMessage, _body: unknown) {
  const raw = (req as IncomingMessage & { rawBody?: Buffer }).rawBody;
  if (!raw || raw.length > 4096)
    throw new BadRequestException({ code: "CONTRACT_REQUEST_INVALID" });
  try {
    return parseContractObject(raw);
  } catch {
    throw new BadRequestException({ code: "CONTRACT_REQUEST_INVALID" });
  }
}
@Controller("internal/contracts")
class CrossServiceController {
  constructor(@Inject(token) private readonly d: Dependencies) {}
  private async admit(
    req: IncomingMessage,
    action: Parameters<ContractHttpAdmission["admit"]>[1],
    resource: string,
  ) {
    this.d.current();
    if (!this.d.admission)
      throw new ServiceUnavailableException({
        code: "CONTRACT_AUTHORITY_UNAVAILABLE",
      });
    return this.d.admission.admit(req, action, resource);
  }
  private async safe(work: () => Promise<unknown>) {
    try {
      const result = await work();
      this.d.current();
      return result;
    } catch (e) {
      if (
        e instanceof HttpException &&
        [400, 401, 403, 404, 409, 503].includes(e.getStatus())
      )
        throw e;
      throw new ServiceUnavailableException({ code: "CONTRACT_UNAVAILABLE" });
    }
  }
  @Post("handoff/accepted-offer")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  accepted(@Req() req: IncomingMessage, @Body() body: unknown) {
    return this.safe(async () => {
      this.d.current();
      const b = handoffBinding(strictBody(req, body)),
        key = header(req, "idempotency-key");
      if (!uuid(key))
        throw new BadRequestException({ code: "CONTRACT_REQUEST_INVALID" });
      const ctx = await this.admit(req, "ACCEPTED_OFFER_HANDOFF", b.offerId);
      return this.d.journal.submit(ctx, key, b);
    });
  }
  @Get("handoff/results/:requestKey")
  @Header("Cache-Control", "no-store")
  result(@Req() req: IncomingMessage, @Param("requestKey") key: string) {
    return this.safe(async () => {
      const ctx = await this.admit(req, "READ_HANDOFF_RESULT", key);
      return this.d.journal.lookup(ctx, key);
    });
  }
  @Post("handoff/replacement")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  replacement(@Req() req: IncomingMessage, @Body() body: unknown) {
    return this.safe(async () => {
      this.d.current();
      const b = strictBody(req, body);
      if (
        Object.keys(b).sort().join() !==
          "contractRevision,offerId,offerRevision,originalAssignmentId,originalContractId,originalContractRevision,replacementRequestId" ||
        ![
          b.originalAssignmentId,
          b.originalContractId,
          b.replacementRequestId,
          b.offerId,
        ].every(uuid) ||
        ![
          b.originalContractRevision,
          b.offerRevision,
          b.contractRevision,
        ].every(rev)
      )
        throw new BadRequestException({ code: "CONTRACT_REQUEST_INVALID" });
      const key = header(req, "idempotency-key");
      if (!uuid(key))
        throw new BadRequestException({ code: "CONTRACT_REQUEST_INVALID" });
      const ctx = await this.admit(
        req,
        "REPLACEMENT_CONTRACT_HANDOFF",
        b.originalAssignmentId as string,
      );
      ctx.check("MUTATION");
      throw new ServiceUnavailableException({
        code: "REPLACEMENT_POLICY_PENDING",
      });
    });
  }
  private async assignment(ctx: HttpAdmission, id: string, revision: number) {
    const row = (
      await this.d.pool.query(
        "SELECT id,worker_id,publisher_id FROM accepted_contract WHERE assignment_id=$1",
        [id],
      )
    ).rows[0];
    ctx.check("DISCLOSURE");
    if (!row)
      throw new HttpException({ code: "CONTRACT_CONTEXT_NOT_FOUND" }, 404);
    if (revision !== 1)
      throw new ConflictException({ code: "CONTRACT_BINDING_CONFLICT" });
    return row;
  }
  private revision(req: IncomingMessage) {
    const value = header(req, "x-contract-revision");
    if (!/^[1-9][0-9]{0,9}$/.test(value) || !rev(Number(value)))
      throw new BadRequestException({ code: "CONTRACT_REQUEST_INVALID" });
    return Number(value);
  }
  private read(work: () => Promise<unknown>) {
    return this.safe(async () => {
      try {
        return await work();
      } catch (e) {
        if (e instanceof HttpException && [403, 404].includes(e.getStatus()))
          throw new HttpException({ code: "CONTRACT_CONTEXT_NOT_FOUND" }, 404);
        throw e;
      }
    });
  }
  @Get("assignments/:assignmentId/completion-evidence")
  @Header("Cache-Control", "no-store")
  completion(@Req() req: IncomingMessage, @Param("assignmentId") id: string) {
    return this.read(async () => {
      this.d.current();
      const revision = this.revision(req),
        ctx = await this.admit(req, "READ_COMPLETION_EVIDENCE", id);
      ctx.check("DISCLOSURE");
      await this.assignment(ctx, id, revision);
      const r = (await this.d.owners.completion(ctx, id, revision)) as Record<
        string,
        unknown
      >;
      ctx.check("DISCLOSURE");
      if (!r || r.assignmentId !== id || r.contractRevision !== revision)
        throw new ConflictException({ code: "EVIDENCE_BINDING_INVALID" });
      const approved = r.status === "APPROVED";
      const fields = approved
        ? [
            "assignmentId",
            "contractRevision",
            "status",
            "submissionId",
            "submissionRevision",
            "approvalId",
          ]
        : ["assignmentId", "contractRevision", "status"];
      if (
        Object.keys(r).sort().join() !== fields.sort().join() ||
        (!approved &&
          !["PENDING", "MISSING", "REJECTED", "REVOKED"].includes(
            String(r.status),
          )) ||
        (approved &&
          (!uuid(r.submissionId) ||
            !uuid(r.approvalId) ||
            !rev(r.submissionRevision)))
      )
        throw new ServiceUnavailableException({ code: "EVIDENCE_UNAVAILABLE" });
      return r;
    });
  }
  @Get("assignments/:assignmentId/membership")
  @Header("Cache-Control", "no-store")
  membership(@Req() req: IncomingMessage, @Param("assignmentId") id: string) {
    return this.read(async () => {
      const revision = this.revision(req),
        ctx = await this.admit(req, "READ_ASSIGNMENT_MEMBERSHIP", id);
      ctx.check("DISCLOSURE");
      const assignment = await this.assignment(ctx, id, revision);
      const parties = new Set([assignment.worker_id, assignment.publisher_id]);
      const r = (await this.d.owners.membership(ctx, id, revision)) as Record<
        string,
        unknown
      >;
      ctx.check("DISCLOSURE");
      if (
        !r ||
        r.assignmentId !== id ||
        r.contractRevision !== revision ||
        Object.keys(r).sort().join() !== "assignmentId,contractRevision,fields"
      )
        throw new ServiceUnavailableException({
          code: "MEMBERSHIP_UNAVAILABLE",
        });
      const allowed = ctx.membershipFields;
      if (
        !allowed?.length ||
        !r.fields ||
        typeof r.fields !== "object" ||
        Array.isArray(r.fields) ||
        Object.keys(r.fields).sort().join() !== [...allowed].sort().join()
      )
        throw new ServiceUnavailableException({
          code: "MEMBERSHIP_UNAVAILABLE",
        });
      for (const [key, value] of Object.entries(r.fields))
        if (
          key === "eligible"
            ? typeof value !== "boolean"
            : !["participantAccountIds", "recipientAccountIds"].includes(key) ||
              !Array.isArray(value) ||
              value.length > 8 ||
              !value.every(uuid) ||
              new Set(value).size !== value.length ||
              !value.every((accountId) => parties.has(accountId))
        )
          throw new ServiceUnavailableException({
            code: "MEMBERSHIP_UNAVAILABLE",
          });
      return r;
    });
  }
}
@Module({})
export class ContractCrossServiceModule {
  static withOptions(
    pool: Pool,
    profile: string,
    options?: CrossServiceOptions,
    assertCurrent?: () => void,
  ): DynamicModule {
    if (
      profile === "REVIEWED_NON_PRODUCTION" &&
      process.env.NODE_ENV === "production"
    )
      throw Error("Non-production Contract HTTP composition rejected");
    const current = () => {
      if (
        profile !== "REVIEWED_NON_PRODUCTION" ||
        process.env.NODE_ENV === "production" ||
        !options ||
        !assertCurrent
      )
        throw new ServiceUnavailableException({
          code: "CONTRACT_AUTHORITY_UNAVAILABLE",
        });
      const v: unknown = assertCurrent();
      if (v !== undefined) {
        if (typeof (v as { then?: unknown })?.then === "function")
          void Promise.resolve(v).catch(() => {});
        throw new ServiceUnavailableException({
          code: "CONTRACT_AUTHORITY_UNAVAILABLE",
        });
      }
    };
    return {
      module: ContractCrossServiceModule,
      controllers: [CrossServiceController],
      providers: [
        {
          provide: token,
          useValue: {
            pool,
            current,
            admission: options
              ? new ContractHttpAdmission(
                  pool,
                  options.registrations,
                  options.grants,
                  options.audience,
                )
              : undefined,
            journal: new HandoffJournal(pool, options?.source),
            owners: options?.owners ?? new DeniedContractOwnerReads(),
          },
        },
      ],
    };
  }
}
