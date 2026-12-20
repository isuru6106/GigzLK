import {
  ForbiddenException,
  Injectable,
  ConflictException,
} from "@nestjs/common";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { parseNativeChatMessage, validChatText } from "./message-contract";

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
  // Full fresh identity/session/resource/action check; never a cached permit.
  readonly admittedPrincipal?: Readonly<ChatPrincipal>;
  authorizeAction?(
    principal: ChatPrincipal,
    assignmentId: string,
    action: "OPEN" | "HISTORY" | "SEND",
  ): Promise<ConversationContext>;
  requireConversation(
    principal: ChatPrincipal,
    assignmentId: string,
  ): Promise<ConversationContext>;
  requireAction?(
    principal: ChatPrincipal,
    assignmentId: string,
    action: "OPEN" | "HISTORY" | "SEND",
  ): Promise<void>;
  // A room lookup never grants moderation. Runtime adapters omit this grant.
  requireModeration?(
    principal: ChatPrincipal,
    conversationId: string,
    sequence: string,
  ): Promise<void>;
  requireReadReceipt?(
    principal: ChatPrincipal,
    conversationId: string,
    sequence: string,
  ): Promise<void>;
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
  body: string | null;
  created_at: Date;
  deleted?: true;
}
function canonicalMessage(message: Message): Message {
  const wire = parseNativeChatMessage({
    ...message,
    created_at: message.created_at.toISOString(),
  });
  return { ...wire, created_at: message.created_at };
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
    action: "OPEN" | "HISTORY" | "SEND" = "HISTORY",
  ): Promise<ConversationContext> {
    const compound = this.authority.authorizeAction?.bind(this.authority);
    if (!compound) same(principal, await this.authority.verify());
    reference(principal.accountId);
    reference(principal.serviceId);
    const context = compound
      ? await compound(principal, assignmentId, action)
      : await this.authority.requireConversation(principal, assignmentId);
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
    if (!compound) {
      await this.authority.requireAction?.(principal, assignmentId, action);
      same(principal, await this.authority.verify());
    }
    return context;
  }
  async open(assignmentId: string): Promise<string> {
    reference(assignmentId);
    const principal = Object.freeze({ ...(await this.authority.verify()) });
    const context = await this.authorize(principal, assignmentId, "OPEN");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        ["chat:" + assignmentId],
      );
      const current = await this.authorize(principal, assignmentId, "OPEN");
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
      await this.authorize(principal, assignmentId, "OPEN");
      return row.id as string;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  private async conversation(
    id: string,
    principal: ChatPrincipal,
    action: "OPEN" | "HISTORY" | "SEND" = "HISTORY",
  ) {
    const found = await this.pool.query(
      "SELECT * FROM chat_conversation WHERE id=$1",
      [id],
    );
    const row = found.rows[0];
    if (!row) throw new ForbiddenException("Chat access denied");
    const context = await this.authorize(
      principal,
      row.assignment_id as string,
      action,
    );
    if (
      row.worker_id !== context.workerId ||
      row.publisher_id !== context.publisherId
    )
      throw new ForbiddenException("Conversation binding changed");
    return context.assignmentId;
  }
  async authorizeDisclosure(
    id: string,
    action: "SEND" | "HISTORY",
  ): Promise<void> {
    // The immutable admitted identity is supplied only through the pinned verifier.
    const principal =
      this.authority.authorizeAction && this.authority.admittedPrincipal
        ? Object.freeze({ ...this.authority.admittedPrincipal })
        : Object.freeze({ ...(await this.authority.verify()) });
    await this.conversation(id, principal, action);
  }
  async send(id: string, requestId: string, body: string): Promise<Message> {
    identifier(id);
    identifier(requestId);
    if (!validChatText(body)) throw new Error("Invalid message");
    const principal =
      this.authority.authorizeAction && this.authority.admittedPrincipal
        ? Object.freeze({ ...this.authority.admittedPrincipal })
        : Object.freeze({ ...(await this.authority.verify()) });
    const assignmentId = await this.conversation(id, principal, "SEND");
    const client = await this.pool.connect();
    let message: Message;
    try {
      await client.query("BEGIN");
      const locked = await client.query<{
        assignment_id: string;
        worker_id: string;
        publisher_id: string;
      }>(
        "SELECT assignment_id,worker_id,publisher_id FROM chat_conversation WHERE id=$1 FOR UPDATE",
        [id],
      );
      const row = locked.rows[0];
      if (!row || row.assignment_id !== assignmentId)
        throw new ForbiddenException("Conversation binding changed");
      const lockedContext = await this.authorize(
        principal,
        assignmentId,
        "SEND",
      );
      if (
        row.worker_id !== lockedContext.workerId ||
        row.publisher_id !== lockedContext.publisherId
      )
        throw new ForbiddenException("Conversation binding changed");
      const existing = await client.query<Message>(
        "SELECT sequence::text,sender_id,body,created_at FROM chat_message WHERE conversation_id=$1 AND sender_id=$2 AND request_id=$3",
        [id, principal.accountId, requestId],
      );
      // The idempotency read can wait too: refresh immediately before mutation.
      await this.authorize(principal, assignmentId, "SEND");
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
      // INSERT/lookup waits cannot carry authority across to commit.
      await this.authorize(principal, assignmentId, "SEND");
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    // COMMIT is a wait too: retain the distinct post-commit read checkpoint.
    await this.authorize(principal, assignmentId, "SEND");
    const deletion = await this.pool.query(
      "SELECT 1 FROM chat_message_deletion WHERE conversation_id=$1 AND sequence=$2::bigint",
      [id, message.sequence],
    );
    await this.authorize(principal, assignmentId, "SEND");
    return canonicalMessage(
      deletion.rowCount ? { ...message, body: null, deleted: true } : message,
    );
  }
  async history(id: string, after = "0"): Promise<readonly Message[]> {
    identifier(id);
    if (
      !/^(0|[1-9][0-9]{0,18})$/.test(after) ||
      BigInt(after) > 9223372036854775807n
    )
      throw new Error("Invalid message cursor");
    const principal = Object.freeze({ ...(await this.authority.verify()) });
    const assignmentId = await this.conversation(id, principal);
    const result = await this.pool.query<Message>(
      "SELECT m.sequence::text,m.sender_id,CASE WHEN d.sequence IS NULL THEN m.body ELSE NULL END AS body,m.created_at FROM chat_message m LEFT JOIN chat_message_deletion d USING(conversation_id,sequence) WHERE m.conversation_id=$1 AND m.sequence>$2::bigint ORDER BY m.sequence LIMIT 50",
      [id, after],
    );
    await this.authorize(principal, assignmentId, "HISTORY");
    return Object.freeze(result.rows.map(canonicalMessage));
  }

  /** Records only this authenticated participant's watermark, not comprehension. */
  async markRead(id: string, sequence: string): Promise<string> {
    identifier(id);
    this.sequence(sequence);
    const admitted = await this.authority.verify();
    const principal = Object.freeze({ ...admitted });
    const assignment = await this.conversation(id, principal);
    const check = async () => {
      await this.conversation(id, principal);
      if (!this.authority.requireReadReceipt)
        throw new ForbiddenException("Read receipt policy unavailable");
      await this.authority.requireReadReceipt(principal, id, sequence);
      await this.conversation(id, principal);
    };
    await check();
    const client = await this.pool.connect();
    let result: string;
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT id FROM chat_conversation WHERE id=$1 FOR UPDATE",
        [id],
      );
      await check();
      const target = await client.query(
        "SELECT sequence FROM chat_message WHERE conversation_id=$1 AND sequence=$2::bigint",
        [id, sequence],
      );
      if (!target.rowCount)
        throw new ForbiddenException("Receipt target unavailable");
      const saved = await client.query<{ sequence: string }>(
        "INSERT INTO chat_read_receipt(conversation_id,account_id,sequence) VALUES($1,$2,$3::bigint) ON CONFLICT(conversation_id,account_id) DO UPDATE SET sequence=GREATEST(chat_read_receipt.sequence,EXCLUDED.sequence) RETURNING sequence::text",
        [id, principal.accountId, sequence],
      );
      result = saved.rows[0].sequence;
      await check();
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    await this.authorize(principal, assignment);
    await check();
    return result;
  }
  private sequence(value: string) {
    if (
      typeof value !== "string" ||
      !/^[1-9][0-9]{0,18}$/.test(value) ||
      BigInt(value) > 9223372036854775807n
    )
      throw new Error("Invalid message sequence");
  }
  /** Immutable retained content plus append-only moderation metadata. No hard delete. */
  async softDelete(
    id: string,
    sequence: string,
    requestId: string,
    reason: string,
  ): Promise<void> {
    identifier(id);
    identifier(requestId);
    this.sequence(sequence);
    if (typeof reason !== "string" || !/^[A-Z][A-Z0-9_]{0,63}$/.test(reason))
      throw new Error("Invalid moderation reason");
    const principal = Object.freeze({ ...(await this.authority.verify()) });
    const assignment = await this.conversation(id, principal);
    const check = async () => {
      await this.conversation(id, principal);
      if (!this.authority.requireModeration)
        throw new ForbiddenException("Moderation authority unavailable");
      await this.authority.requireModeration(principal, id, sequence);
      await this.conversation(id, principal);
    };
    await check();
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT id FROM chat_conversation WHERE id=$1 FOR UPDATE",
        [id],
      );
      await check();
      const target = await client.query(
        "SELECT sequence FROM chat_message WHERE conversation_id=$1 AND sequence=$2::bigint",
        [id, sequence],
      );
      if (!target.rowCount) throw new ForbiddenException("Message unavailable");
      const prior = await client.query(
        "SELECT conversation_id,sequence::text,reason FROM chat_message_deletion WHERE service_id=$1 AND actor_id=$2 AND request_id=$3",
        [principal.serviceId, principal.accountId, requestId],
      );
      if (
        prior.rows.length &&
        (prior.rows[0].conversation_id !== id ||
          prior.rows[0].sequence !== sequence ||
          prior.rows[0].reason !== reason)
      )
        throw new ConflictException("Moderation operation conflict");
      if (!prior.rows.length) {
        const removed = await client.query(
          "SELECT sequence FROM chat_message_deletion WHERE conversation_id=$1 AND sequence=$2::bigint",
          [id, sequence],
        );
        if (removed.rowCount)
          throw new ConflictException("Message already moderated");
        await client.query(
          "INSERT INTO chat_message_deletion(conversation_id,sequence,service_id,actor_id,request_id,reason) VALUES($1,$2::bigint,$3,$4,$5,$6)",
          [
            id,
            sequence,
            principal.serviceId,
            principal.accountId,
            requestId,
            reason,
          ],
        );
      }
      await check();
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    await check();
    await this.authorize(principal, assignment);
  }
}
