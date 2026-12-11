import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import { CrewGroups } from "./groups";
import { CrewStaffing } from "./staffing";
import { CrewAssignments } from "./assignments";
import { CrewProgress } from "./progress";
import {
  DomainGuard,
  parse,
  proof,
  revision,
  text,
  uuid,
} from "./http-boundary";
export const groupCommand = z.discriminatedUnion("action", [
  z
    .object({ action: z.literal("CREATE_CREW"), crewId: uuid, name: text(200) })
    .strict(),
  ...(["INVITE_MEMBER", "REMOVE_MEMBER"] as const).map((action) =>
    z
      .object({
        action: z.literal(action),
        crewId: uuid,
        expectedRevision: revision,
        workerId: uuid,
      })
      .strict(),
  ),
  ...(["JOIN_CREW", "DECLINE_CREW", "LEAVE_CREW"] as const).map((action) =>
    z.object({ action: z.literal(action), crewId: uuid }).strict(),
  ),
  z
    .object({
      action: z.literal("ARCHIVE_CREW"),
      crewId: uuid,
      expectedRevision: revision,
    })
    .strict(),
]);
export const staffingCommand = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("CREATE"),
      requestId: uuid,
      shiftId: uuid,
      shiftRevision: text(100),
      roles: z
        .array(
          z
            .object({
              id: uuid,
              name: text(200),
              quantity: z.number().int().min(1).max(50),
            })
            .strict(),
        )
        .min(1)
        .max(10),
    })
    .strict(),
  z
    .object({
      action: z.literal("INVITE"),
      requestId: uuid,
      expectedRevision: revision,
      roleId: uuid,
      workerIds: z.array(uuid).min(1).max(100),
      expiresAt: z.string().datetime(),
    })
    .strict(),
  z
    .object({
      action: z.literal("INVITE_CREW"),
      requestId: uuid,
      expectedRevision: revision,
      roleId: uuid,
      crewId: uuid,
      crewRevision: revision,
      expiresAt: z.string().datetime(),
    })
    .strict(),
  ...(["ACCEPT", "DECLINE", "CANCEL_INVITATION"] as const).map((action) =>
    z
      .object({
        action: z.literal(action),
        requestId: uuid,
        invitationId: uuid,
      })
      .strict(),
  ),
  ...(["EXPIRE", "CANCEL_REQUEST"] as const).map((action) =>
    z.object({ action: z.literal(action), requestId: uuid }).strict(),
  ),
]);
export const assignmentInput = z
  .object({ requestId: uuid, invitationId: uuid })
  .strict();
@Controller("api/v1/crew")
@UseGuards(DomainGuard)
export class CrewController {
  constructor(
    @Inject(CrewGroups) private readonly groups: CrewGroups,
    @Inject(CrewStaffing) private readonly staffing: CrewStaffing,
    @Inject(CrewAssignments) private readonly assignments: CrewAssignments,
    @Inject(CrewProgress) private readonly progress: CrewProgress,
  ) {}
  @Post("groups/commands")
  @Header("Cache-Control", "no-store")
  group(
    @Req() req: Record<symbol, unknown>,
    @Headers("idempotency-key") key: unknown,
    @Body() input: unknown,
  ) {
    return this.groups.mutate(
      proof(req),
      parse(uuid, key),
      parse(groupCommand, input),
    );
  }
  @Get("groups/:crewId/members")
  @Header("Cache-Control", "no-store")
  members(@Req() req: Record<symbol, unknown>, @Param("crewId") id: string) {
    return this.groups.members(proof(req), parse(uuid, id));
  }
  @Post("staffing/commands")
  @Header("Cache-Control", "no-store")
  staff(
    @Req() req: Record<symbol, unknown>,
    @Headers("idempotency-key") key: unknown,
    @Body() input: unknown,
  ) {
    return this.staffing.mutate(
      proof(req),
      parse(uuid, key),
      parse(staffingCommand, input),
    );
  }
  @Get("staffing/:requestId")
  @Header("Cache-Control", "no-store")
  summary(@Req() req: Record<symbol, unknown>, @Param("requestId") id: string) {
    return this.staffing.summary(proof(req), parse(uuid, id));
  }
  @Post("assignments")
  @Header("Cache-Control", "no-store")
  prepare(
    @Req() req: Record<symbol, unknown>,
    @Headers("idempotency-key") key: unknown,
    @Body() input: unknown,
  ) {
    const b = parse(assignmentInput, input);
    return this.assignments.prepare(
      proof(req),
      parse(uuid, key),
      b.requestId,
      b.invitationId,
    );
  }
  @Get("assignments/:operationId")
  @Header("Cache-Control", "no-store")
  inspect(
    @Req() req: Record<symbol, unknown>,
    @Param("operationId") id: string,
  ) {
    return this.assignments.inspect(proof(req), parse(uuid, id));
  }
  // External assignment dispatch stays behind its separately denying transport.
  @Post("assignments/:operationId/reconcile")
  @Header("Cache-Control", "no-store")
  process(
    @Req() req: Record<symbol, unknown>,
    @Param("operationId") id: string,
    @Body() input: unknown,
  ) {
    parse(z.object({}).strict(), input);
    return this.assignments.process(proof(req), parse(uuid, id));
  }
  @Get("staffing/:requestId/batches")
  @Header("Cache-Control", "no-store")
  batches(
    @Req() req: Record<symbol, unknown>,
    @Param("requestId") id: string,
    @Query() query: unknown,
  ) {
    const b = parse(
      z
        .object({
          limit: z
            .string()
            .regex(/^[1-9][0-9]?$/)
            .transform(Number)
            .refine((n) => n <= 50)
            .optional(),
          afterBatchId: uuid.optional(),
        })
        .strict(),
      query,
    );
    return this.progress.batches(proof(req), parse(uuid, id), b);
  }
  @Get("staffing/:requestId/batches/:batchId")
  @Header("Cache-Control", "no-store")
  batch(
    @Req() req: Record<symbol, unknown>,
    @Param("requestId") id: string,
    @Param("batchId") batch: string,
  ) {
    return this.progress.batch(proof(req), parse(uuid, id), parse(uuid, batch));
  }
}
