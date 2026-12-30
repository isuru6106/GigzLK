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
  private async publish(reference: RedactionReference, signal: AbortSignal): Promise<void> {
    if (this.publication) throw Error("Redaction relay unavailable");
    const work = Promise.resolve().then(() => {
      signal.throwIfAborted();
      this.publisher.assertReady();
      return this.publisher.publish(reference, signal);
    });
    this.publication = work;
    void work.then(() => { this.publication = undefined; }, () => { this.publication = undefined; });
    await work;
    signal.throwIfAborted();
  }
  async runOnce(limit = 25): Promise<number> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw Error("Invalid redaction batch");
    let client: PoolClient | undefined;
    let discard = false;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // One budget includes acquisition, SQL, publication, settlement and cleanup.
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        discard = true;
        controller.abort();
        reject(Error("Redaction relay unavailable"));
      }, 5000);
    });
    const bounded = <T>(work: () => Promise<T>): Promise<T> => {
      controller.signal.throwIfAborted();
      return Promise.race([Promise.resolve().then(() => {
        controller.signal.throwIfAborted();
        return work();
      }), deadline]);
    };
    try {
      this.publisher.assertReady();
      client = await bounded(async () => {
        const acquired = await this.pool.connect();
        // A queued acquisition may finish after the caller has timed out.
        if (controller.signal.aborted) {
          acquired.release(true);
          throw Error("Redaction relay unavailable");
        }
        return acquired;
      });
      await bounded(() => client!.query("BEGIN"));
      const pending = await bounded(() => client!.query<{conversation_id: string; sequence: string}>(
        "SELECT conversation_id,sequence::text FROM chat_redaction_handoff WHERE published_at IS NULL ORDER BY conversation_id,sequence LIMIT $1 FOR UPDATE SKIP LOCKED", [limit]));
      this.publisher.assertReady();
      for (const row of pending.rows) {
        JoinSchema.parse({conversationId: row.conversation_id});
        if (!/^[1-9][0-9]{0,18}$/.test(row.sequence) || BigInt(row.sequence)>9223372036854775807n) throw Error("Invalid redaction reference");
        this.publisher.assertReady();
        await bounded(() => this.publish(Object.freeze({conversationId: row.conversation_id, sequence: row.sequence}), controller.signal));
        this.publisher.assertReady();
        await bounded(() => client!.query("UPDATE chat_redaction_handoff SET published_at=clock_timestamp() WHERE conversation_id=$1 AND sequence=$2::bigint", [row.conversation_id,row.sequence]));
      }
      this.publisher.assertReady();
      // COMMIT timeout is unknown, not proof of rollback. A future run consults
      // the original durable reference; no replacement identity is created.
      await bounded(() => client!.query("COMMIT"));
      return pending.rowCount ?? 0;
    } catch {
      if (client && !discard) { try { await bounded(() => client!.query("ROLLBACK")); } catch { discard = true; } }
      // SQL/provider errors may contain retained text, recipient data or credentials.
      throw Error("Redaction relay unavailable");
    } finally { clearTimeout(timer); controller.abort(); client?.release(discard); }
  }
}
