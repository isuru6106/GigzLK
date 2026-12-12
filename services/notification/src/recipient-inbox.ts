import {
  Injectable,
  Module,
  Controller,
  Get,
  Post,
  Req,
  Param,
  HttpCode,
  Header,
  HttpException,
} from '@nestjs/common';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { visit } from 'jsonc-parser';
import { DatabaseService } from './database.service';
import { Prisma } from './generated/prisma/client';

export interface InboxPrincipal {
  readonly accountId: string;
  readonly serviceId: string;
}
export interface InboxEvent {
  eventId: string;
  recipientAccountId: string;
  kind: string;
  resourceId: string;
}
export interface InboxAdmission {
  verify(): Promise<InboxPrincipal>;
  require(
    action: 'LIST' | 'MARK_READ' | 'DISCLOSE',
    id?: string,
  ): Promise<void>;
  resolveEvent?(event: InboxEvent): Promise<void>;
}
@Injectable()
export class RecipientInboxAuthority {
  admit(
    _request: Request,
    _action: 'LIST' | 'MARK_READ' | 'EVENT',
  ): Promise<InboxAdmission> {
    void _request;
    void _action;
    return Promise.reject(Error('INBOX_AUTHORITY_UNAVAILABLE'));
  }
}
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export function inboxId(value: unknown): string {
  if (typeof value !== 'string' || !uuid.test(value))
    throw Error('INVALID_REQUEST');
  return value.toLowerCase();
}
export function inboxFields(
  input: unknown,
  fields: string[],
): Record<string, unknown> {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).length !== fields.length ||
    !fields.every((f) => Object.hasOwn(input, f))
  )
    throw Error('INVALID_REQUEST');
  return input as Record<string, unknown>;
}
function strictBody(request: Request, fields: string[]) {
  const raw = (request as Request & { rawBody?: Buffer }).rawBody;
  if (!raw || raw.length > 4096) throw Error('INVALID_REQUEST');
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
    const stack: Set<string>[] = [];
    visit(
      text,
      {
        onObjectBegin() {
          stack.push(new Set());
        },
        onObjectProperty(key) {
          const keys = stack.at(-1);
          if (!keys || keys.has(key)) throw Error('INVALID_REQUEST');
          keys.add(key);
        },
        onObjectEnd() {
          stack.pop();
        },
        onError() {
          throw Error('INVALID_REQUEST');
        },
      },
      { disallowComments: true, allowTrailingComma: false },
    );
    return inboxFields(JSON.parse(text), fields);
  } catch {
    throw Error('INVALID_REQUEST');
  }
}
export async function pinInbox(admission: InboxAdmission) {
  const first = await admission.verify();
  if (
    typeof first.serviceId !== 'string' ||
    !/^[\x21-\x7e]{1,120}$/.test(first.serviceId)
  )
    throw Error('INBOX_UNAVAILABLE');
  const principal = Object.freeze({
    accountId: inboxId(first.accountId),
    serviceId: first.serviceId,
    scope: JSON.stringify([first.serviceId, inboxId(first.accountId)]),
  });
  if (
    typeof principal.scope !== 'string' ||
    !/^[\x21-\x7e]{1,200}$/.test(principal.scope)
  )
    throw Error('INBOX_UNAVAILABLE');
  return {
    principal,
    async check(action: 'LIST' | 'MARK_READ' | 'DISCLOSE', id?: string) {
      const same = async () => {
        const p = await admission.verify();
        if (
          p.accountId !== principal.accountId ||
          p.serviceId !== principal.serviceId
        )
          throw Error('INBOX_UNAVAILABLE');
      };
      await same();
      await admission.require(action, id);
      await same();
    },
  };
}
@Injectable()
export class RecipientInboxService {
  constructor(private readonly db: DatabaseService) {}
  async list(admission: InboxAdmission, after?: string) {
    const pinned = await pinInbox(admission);
    await pinned.check('LIST');
    let cursor: { createdAt: Date; id: string } | undefined;
    if (after !== undefined) {
      const item = await this.db.recipientInboxItem.findFirst({
        where: {
          id: inboxId(after),
          recipientAccountId: pinned.principal.accountId,
        },
      });
      if (!item) throw Error('INBOX_UNAVAILABLE');
      cursor = item;
    }
    const items = await this.db.recipientInboxItem.findMany({
      where: {
        recipientAccountId: pinned.principal.accountId,
        ...(cursor
          ? {
              OR: [
                { createdAt: { gt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { gt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 50,
    });
    await pinned.check('DISCLOSE');
    return {
      items: items.map((item) => ({
        id: item.id,
        kind: item.kind,
        resourceId: item.resourceId,
        createdAt: item.createdAt.toISOString(),
        readAt: item.readAt?.toISOString() ?? null,
      })),
      nextAfter: items.length === 50 ? items.at(-1)!.id : null,
    };
  }
  async markRead(admission: InboxAdmission, id: string, operationId: string) {
    id = inboxId(id);
    operationId = inboxId(operationId);
    const pinned = await pinInbox(admission);
    await pinned.check('MARK_READ', id);
    const result = await this.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['inbox', pinned.principal.scope, operationId])},0))::text`;
        await pinned.check('MARK_READ', id);
        await tx.$queryRaw`SELECT "id" FROM "RecipientInboxItem" WHERE "id"=${id}::uuid FOR UPDATE`;
        await pinned.check('MARK_READ', id);
        const item = await tx.recipientInboxItem.findFirst({
          where: { id, recipientAccountId: pinned.principal.accountId },
        });
        if (!item) throw Error('INBOX_UNAVAILABLE');
        const old = await tx.recipientInboxOperation.findUnique({
          where: {
            ownerScope_operationId: {
              ownerScope: pinned.principal.scope,
              operationId,
            },
          },
        });
        if (old) {
          if (old.notificationId !== id) throw Error('OPERATION_CONFLICT');
          return old.result;
        }
        if (!item.readAt)
          await tx.$executeRaw`UPDATE "RecipientInboxItem" SET "readAt"=GREATEST("createdAt",clock_timestamp()) WHERE "id"=${id}::uuid`;
        const saved = item.readAt
          ? item
          : await tx.recipientInboxItem.findUniqueOrThrow({ where: { id } });
        const output = { id, readAt: saved.readAt!.toISOString() };
        await tx.recipientInboxOperation.create({
          data: {
            ownerScope: pinned.principal.scope,
            operationId,
            notificationId: id,
            result: output,
          },
        });
        await pinned.check('MARK_READ', id);
        return output;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        timeout: 15000,
      },
    );
    await pinned.check('DISCLOSE', id);
    return result;
  }
  async receive(admission: InboxAdmission, event: InboxEvent) {
    const pinned = await pinInbox(admission);
    const descriptor = Object.freeze({
      eventId: inboxId(event.eventId),
      recipientAccountId: inboxId(event.recipientAccountId),
      resourceId: inboxId(event.resourceId),
      kind: event.kind,
    });
    if (
      typeof descriptor.kind !== 'string' ||
      !/^[A-Z][A-Z0-9_]{0,99}$/.test(descriptor.kind) ||
      !admission.resolveEvent
    )
      throw Error('INVALID_REQUEST');
    await admission.resolveEvent(descriptor);
    await pinned.check('DISCLOSE');
    const result = await this.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['inbox-event', descriptor.eventId])},0))::text`;
        await admission.resolveEvent!(descriptor);
        await pinned.check('DISCLOSE');
        const old = await tx.recipientInboxItem.findUnique({
          where: { eventId: descriptor.eventId },
        });
        if (old) {
          if (
            old.producerScope !== pinned.principal.scope ||
            old.recipientAccountId !== descriptor.recipientAccountId ||
            old.kind !== descriptor.kind ||
            old.resourceId !== descriptor.resourceId
          )
            throw Error('OPERATION_CONFLICT');
          return { id: old.id };
        }
        const item = await tx.recipientInboxItem.create({
          data: {
            id: randomUUID(),
            ...descriptor,
            producerScope: pinned.principal.scope,
          },
        });
        await pinned.check('DISCLOSE');
        return { id: item.id };
      },
      { timeout: 15000 },
    );
    await pinned.check('DISCLOSE');
    return result;
  }
}
@Controller('internal/v1/notifications/recipient-inbox')
export class RecipientInboxController {
  constructor(
    private readonly authority: RecipientInboxAuthority,
    private readonly service: RecipientInboxService,
  ) {}
  private async run(
    request: Request,
    action: 'LIST' | 'MARK_READ' | 'EVENT',
    run: (admission: InboxAdmission) => Promise<unknown>,
  ) {
    request.res?.setHeader('Cache-Control', 'no-store');
    try {
      const admission = await this.authority.admit(request, action);
      const { principal } = await pinInbox(admission);
      const verify = async () => {
        const now = await admission.verify();
        if (
          now.accountId !== principal.accountId ||
          now.serviceId !== principal.serviceId
        )
          throw Error('INBOX_UNAVAILABLE');
        return principal;
      };
      const bound: InboxAdmission = Object.freeze({
        verify,
        async require(verb: 'LIST' | 'MARK_READ' | 'DISCLOSE', id?: string) {
          await verify();
          await admission.require(verb, id);
          await verify();
        },
        ...(admission.resolveEvent
          ? {
              async resolveEvent(event: InboxEvent) {
                await verify();
                await admission.resolveEvent!(Object.freeze({ ...event }));
                await verify();
              },
            }
          : {}),
      });
      return await run(bound);
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      throw new HttpException(
        {
          code: ['INVALID_REQUEST', 'OPERATION_CONFLICT'].includes(code)
            ? code
            : 'INBOX_UNAVAILABLE',
        },
        code === 'INVALID_REQUEST'
          ? 400
          : code === 'OPERATION_CONFLICT'
            ? 409
            : 503,
      );
    }
  }
  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() request: Request) {
    return this.run(request, 'LIST', (a) => {
      if (
        Object.keys(request.query).some((k) => k !== 'after') ||
        (request.query.after !== undefined &&
          typeof request.query.after !== 'string')
      )
        throw Error('INVALID_REQUEST');
      return this.service.list(a, request.query.after);
    });
  }
  @Post(':id/read')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  mark(@Req() request: Request, @Param('id') id: string) {
    return this.run(request, 'MARK_READ', (a) => {
      const body = strictBody(request, ['operationId']);
      return this.service.markRead(a, id, inboxId(body.operationId));
    });
  }
  @Post('events')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  event(@Req() request: Request) {
    return this.run(request, 'EVENT', (a) => {
      const body = strictBody(request, [
        'eventId',
        'recipientAccountId',
        'kind',
        'resourceId',
      ]);
      return this.service.receive(a, body as unknown as InboxEvent);
    });
  }
}
@Module({
  controllers: [RecipientInboxController],
  providers: [DatabaseService, RecipientInboxAuthority, RecipientInboxService],
})
export class RecipientInboxModule {}
