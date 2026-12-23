import { Pool, type PoolClient } from "pg";
import { JoinSchema } from "./transport-schemas";

export type RedactionReference = Readonly<{ conversationId: string; sequence: string }>;
export interface RedactionPublisher {
  // Trusted composition only. Redis availability/profile selection alone grants nothing.
  assertReady(): void;
  // Observe cancellation before any side effect after an asynchronous wait.
  publish(reference: RedactionReference, signal: AbortSignal): Promise<void>;
}
const denied: RedactionPublisher = Object.freeze({
  assertReady() { throw Error("Redaction publication authority unavailable"); },
  async publish() { throw Error("Redaction publication authority unavailable"); },
});

/** No autonomous polling or accepting registration. The reviewed host owns invocation. */
export class ChatRedactionHandoff {
  private publication?: Promise<void>;
  constructor(private readonly pool: Pool, private readonly publisher: RedactionPublisher = denied) {}
  private async publish(reference: RedactionReference): Promise<void> {
    if (this.publication) throw Error("Redaction relay unavailable");
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const work = Promise.resolve().then(() => {
      controller.signal.throwIfAborted();
      this.publisher.assertReady();
      return this.publisher.publish(reference, controller.signal);
    });
    this.publication = work;
    void work.then(() => { this.publication = undefined; }, () => { this.publication = undefined; });
    try {
      await Promise.race([work, new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(Error("Redaction relay unavailable")); }, 5000);
      })]);
      controller.signal.throwIfAborted();
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }
  async runOnce(limit = 25): Promise<number> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw Error("Invalid redaction batch");
    let client: PoolClient | undefined;
    let discard = false;
    try {
      this.publisher.assertReady();
      client = await this.pool.connect();
      await client.query("BEGIN");
      const pending = await client.query<{conversation_id: string; sequence: string}>(
        "SELECT conversation_id,sequence::text FROM chat_redaction_handoff WHERE published_at IS NULL ORDER BY conversation_id,sequence LIMIT $1 FOR UPDATE SKIP LOCKED", [limit]);
      this.publisher.assertReady();
      for (const row of pending.rows) {
        JoinSchema.parse({conversationId: row.conversation_id});
        if (!/^[1-9][0-9]{0,18}$/.test(row.sequence) || BigInt(row.sequence)>9223372036854775807n) throw Error("Invalid redaction reference");
        this.publisher.assertReady();
        await this.publish(Object.freeze({conversationId: row.conversation_id, sequence: row.sequence}));
        this.publisher.assertReady();
        await client.query("UPDATE chat_redaction_handoff SET published_at=clock_timestamp() WHERE conversation_id=$1 AND sequence=$2::bigint", [row.conversation_id,row.sequence]);
      }
      this.publisher.assertReady();
      await client.query("COMMIT");
      return pending.rowCount ?? 0;
    } catch {
      if (client) { try { await client.query("ROLLBACK"); } catch { discard = true; } }
      // SQL/provider errors may contain retained text, recipient data or credentials.
      throw Error("Redaction relay unavailable");
    } finally { client?.release(discard); }
  }
}
