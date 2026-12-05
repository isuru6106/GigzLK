import {
  ForbiddenException,
  Injectable,
  ConflictException,
} from "@nestjs/common";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";

export interface ChatPrincipal {
  serviceId: string;
  accountId: string;
}
export interface ConversationContext {
  assignmentId: string;
  workerId: string;
  publisherId: string;
}
export interface ChatAuthority {
  verify(): Promise<ChatPrincipal>;
  requireConversation(
    principal: ChatPrincipal,
    assignmentId: string,
  ): Promise<ConversationContext>;
}
export class UnavailableChatAuthority implements ChatAuthority {
  verify(): Promise<ChatPrincipal> {
    return Promise.reject(new ForbiddenException("Chat authority unavailable"));
  }
  requireConversation(): Promise<ConversationContext> {
    return Promise.reject(new ForbiddenException("Chat authority unavailable"));
  }
}
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
function reference(value: string) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value !== value.trim() ||
    value.length > 200 ||
    /[\x00-\x1f\x7f]/.test(value)
  )
    throw new Error("Invalid chat reference");
}
function identifier(value: string) {
  if (typeof value !== "string" || !uuid.test(value))
    throw new Error("Invalid UUID");
}
function same(a: ChatPrincipal, b: ChatPrincipal) {
  if (!a || !b || a.accountId !== b.accountId || a.serviceId !== b.serviceId)
    throw new ForbiddenException("Chat principal changed");
}
export interface Message {
  sequence: string;
  sender_id: string;
  body: string;
  created_at: Date;
}

@Injectable()
export class ChatService {
  constructor(
    private readonly pool: Pool,
    private readonly authority: ChatAuthority,
  ) {}
  private async authorize(
    principal: ChatPrincipal,
    assignmentId: string,
  ): Promise<ConversationContext> {
    same(principal, await this.authority.verify());
    reference(principal.accountId);
    reference(principal.serviceId);
    const context = await this.authority.requireConversation(
      principal,
      assignmentId,
    );
    if (
      !context ||
      context.assignmentId !== assignmentId ||
      ![context.workerId, context.publisherId].includes(principal.accountId)
    )
      throw new ForbiddenException("Chat access denied");
    reference(context.workerId);
    reference(context.publisherId);
    if (context.workerId === context.publisherId)
      throw new ForbiddenException("Invalid participant binding");
    return context;
  }
  async open(assignmentId: string): Promise<string> {
    reference(assignmentId);
    const principal = await this.authority.verify();
    const context = await this.authorize(principal, assignmentId);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        ["chat:" + assignmentId],
      );
      const current = await this.authorize(principal, assignmentId);
      if (
        current.workerId !== context.workerId ||
        current.publisherId !== context.publisherId
      )
        throw new ForbiddenException("Participant binding changed");
      await client.query(
        "INSERT INTO chat_conversation(id,assignment_id,worker_id,publisher_id) VALUES($1,$2,$3,$4) ON CONFLICT(assignment_id) DO NOTHING",
        [randomUUID(), assignmentId, current.workerId, current.publisherId],
      );
      const result = await client.query(
        "SELECT * FROM chat_conversation WHERE assignment_id=$1",
        [assignmentId],
      );
      const row = result.rows[0];
      if (
        row.worker_id !== current.workerId ||
        row.publisher_id !== current.publisherId
      )
        throw new ConflictException("Conversation binding changed");
      await client.query("COMMIT");
      await this.authorize(principal, assignmentId);
      return row.id as string;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  private async conversation(id: string, principal: ChatPrincipal) {
    const found = await this.pool.query(
      "SELECT * FROM chat_conversation WHERE id=$1",
      [id],
    );
    const row = found.rows[0];
    if (!row) throw new ForbiddenException("Chat access denied");
    const context = await this.authorize(
      principal,
      row.assignment_id as string,
    );
    if (
      row.worker_id !== context.workerId ||
      row.publisher_id !== context.publisherId
    )
      throw new ForbiddenException("Conversation binding changed");
    return context.assignmentId;
  }
  async send(id: string, requestId: string, body: string): Promise<Message> {
    identifier(id);
    identifier(requestId);
    if (
      typeof body !== "string" ||
      !body.trim() ||
      [...body].length > 4000 ||
      body.includes("\u0000")
    )
      throw new Error("Invalid message");
    const principal = await this.authority.verify();
    const assignmentId = await this.conversation(id, principal);
    const client = await this.pool.connect();
    let message: Message;
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT id FROM chat_conversation WHERE id=$1 FOR UPDATE",
        [id],
      );
      await this.conversation(id, principal);
      const existing = await client.query<Message>(
        "SELECT sequence::text,sender_id,body,created_at FROM chat_message WHERE conversation_id=$1 AND sender_id=$2 AND request_id=$3",
        [id, principal.accountId, requestId],
      );
      if (existing.rows.length) {
        message = existing.rows[0];
        if (message.body !== body)
          throw new ConflictException(
            "Request ID conflicts with saved message",
          );
      } else {
        const inserted = await client.query<Message>(
          "INSERT INTO chat_message(conversation_id,sender_id,request_id,body) VALUES($1,$2,$3,$4) RETURNING sequence::text,sender_id,body,created_at",
          [id, principal.accountId, requestId, body],
        );
        message = inserted.rows[0];
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    await this.authorize(principal, assignmentId);
    return message;
  }
  async history(id: string, after = "0"): Promise<readonly Message[]> {
    identifier(id);
    if (
      !/^(0|[1-9][0-9]{0,18})$/.test(after) ||
      BigInt(after) > 9223372036854775807n
    )
      throw new Error("Invalid message cursor");
    const principal = await this.authority.verify();
    const assignmentId = await this.conversation(id, principal);
    const result = await this.pool.query<Message>(
      "SELECT sequence::text,sender_id,body,created_at FROM chat_message WHERE conversation_id=$1 AND sequence>$2::bigint ORDER BY chat_message.sequence LIMIT 50",
      [id, after],
    );
    await this.authorize(principal, assignmentId);
    return Object.freeze(result.rows);
  }
}
