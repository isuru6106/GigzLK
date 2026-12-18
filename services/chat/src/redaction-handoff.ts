import { Pool } from "pg";
import { JoinSchema } from "./transport-schemas";

export type RedactionReference = Readonly<{ conversationId: string; sequence: string }>;
export interface RedactionPublisher {
  // Trusted composition only. Redis availability/profile selection alone grants nothing.
  assertReady(): void;
  publish(reference: RedactionReference): Promise<void>;
}
const denied: RedactionPublisher = Object.freeze({
  assertReady() { throw Error("Redaction publication authority unavailable"); },
  async publish() { throw Error("Redaction publication authority unavailable"); },
});

/** No timer or accepting runtime registration. The reviewed host owns invocation. */
export class ChatRedactionHandoff {
  constructor(private readonly pool: Pool, private readonly publisher: RedactionPublisher = denied) {}
  async runOnce(limit = 25): Promise<number> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw Error("Invalid redaction batch");
    this.publisher.assertReady();
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const pending = await client.query<{conversation_id: string; sequence: string}>(
        "SELECT conversation_id,sequence::text FROM chat_redaction_handoff WHERE published_at IS NULL ORDER BY conversation_id,sequence LIMIT $1 FOR UPDATE SKIP LOCKED", [limit]);
      this.publisher.assertReady();
      for (const row of pending.rows) {
        JoinSchema.parse({conversationId: row.conversation_id});
        if (!/^[1-9][0-9]{0,18}$/.test(row.sequence) || BigInt(row.sequence)>9223372036854775807n) throw Error("Invalid redaction reference");
        this.publisher.assertReady();
        await this.publisher.publish(Object.freeze({conversationId: row.conversation_id, sequence: row.sequence}));
        this.publisher.assertReady();
        await client.query("UPDATE chat_redaction_handoff SET published_at=clock_timestamp() WHERE conversation_id=$1 AND sequence=$2::bigint", [row.conversation_id,row.sequence]);
      }
      this.publisher.assertReady();
      await client.query("COMMIT");
      return pending.rowCount ?? 0;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
}
