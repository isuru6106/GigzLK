import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { JoinSchema } from './transport-schemas';
import type { RedactionPublisher, RedactionReference } from './redaction-handoff';

type Claim = RedactionReference & { claim: string; attempts: number };
const denied: RedactionPublisher = {
  assertReady() { throw Error('Relay unavailable'); },
  async publish() { throw Error('Relay unavailable'); },
};

/** Explicit alternative host invocation only. Never run alongside the legacy relay. */
export class QuarantinedRedactionRelay {
  private outstanding?: Promise<void>;
  private running = false;
  constructor(private readonly pool: Pool, private readonly publisher = denied) {}
  async runOnce(): Promise<'idle' | 'published' | 'retry' | 'quarantined'> {
    if (this.running || this.outstanding) throw Error('Redaction relay unavailable');
    this.running = true;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(Error('Redaction relay unavailable')); }, 5000);
    });
    const bounded = <T>(work: () => Promise<T>): Promise<T> => {
      controller.signal.throwIfAborted();
      return Promise.race([Promise.resolve().then(() => { controller.signal.throwIfAborted(); return work(); }), deadline]);
    };
    const transaction = async <T>(run: (client: PoolClient) => Promise<T>): Promise<T> => {
      let client: PoolClient | undefined, discard = false, committing = false;
      try {
        client = await bounded(async () => {
          const acquired = await this.pool.connect();
          if (controller.signal.aborted) { acquired.release(true); throw Error('Relay unavailable'); }
          return acquired;
        });
        await bounded(() => client!.query('BEGIN'));
        const result = await run(client);
        this.publisher.assertReady();
        committing = true;
        await bounded(() => client!.query('COMMIT'));
        committing = false;
        return result;
      } catch (error) {
        discard = committing || controller.signal.aborted;
        if (client && !discard) try { await bounded(() => client!.query('ROLLBACK')); } catch { discard = true; }
        throw error;
      } finally { client?.release(discard); }
    };
    try {
      this.publisher.assertReady();
      const claim = await transaction(async client => {
        const result = await bounded(() => client.query<{conversation_id: string; sequence: string; attempts: number | null}>(`
          SELECT h.conversation_id,h.sequence::text,r.attempts
          FROM chat_redaction_handoff h LEFT JOIN chat_redaction_retry r USING(conversation_id,sequence)
          WHERE h.published_at IS NULL AND r.quarantined_at IS NULL
            AND (r.next_attempt_at IS NULL OR r.next_attempt_at<=clock_timestamp())
          ORDER BY h.conversation_id,h.sequence LIMIT 1 FOR UPDATE OF h SKIP LOCKED`));
        this.publisher.assertReady();
        const row = result.rows[0];
        if (!row) return null;
        // Selection's joined snapshot may precede another worker's commit. The
        // handoff lock serializes all cooperating claim/settlement paths; reread.
        const fresh = await bounded(() => client.query<{attempts:number; quarantined_at:Date|null; due:boolean}>(
          'SELECT attempts,quarantined_at,next_attempt_at<=clock_timestamp() AS due FROM chat_redaction_retry WHERE conversation_id=$1 AND sequence=$2',
          [row.conversation_id,row.sequence]));
        this.publisher.assertReady();
        const retry = fresh.rows[0];
        if (retry && (retry.quarantined_at || !retry.due)) return null;
        if (retry?.attempts === 3) {
          await bounded(() => client.query(`UPDATE chat_redaction_retry SET quarantined_at=clock_timestamp(),failure_reason='LEASE_EXPIRED'
            WHERE conversation_id=$1 AND sequence=$2`, [row.conversation_id,row.sequence]));
          return 'quarantined' as const;
        }
        const value: Claim = { conversationId: row.conversation_id, sequence: row.sequence, claim: randomUUID(), attempts: (retry?.attempts ?? 0)+1 };
        await bounded(() => client.query(`INSERT INTO chat_redaction_retry(conversation_id,sequence,attempts,claim_id,next_attempt_at)
          VALUES($1,$2,$3,$4,clock_timestamp()+interval '30 seconds')
          ON CONFLICT(conversation_id,sequence) DO UPDATE SET attempts=EXCLUDED.attempts,claim_id=EXCLUDED.claim_id,
          last_attempt_at=clock_timestamp(),next_attempt_at=EXCLUDED.next_attempt_at,failure_reason='LEASE_EXPIRED'`,
          [value.conversationId,value.sequence,value.attempts,value.claim]));
        return value;
      });
      if (!claim) return 'idle';
      if (claim === 'quarantined') return claim;
      let reason: 'INVALID_REFERENCE' | 'PUBLICATION_UNAVAILABLE' | null = null;
      try {
        JoinSchema.parse({conversationId:claim.conversationId});
        if (!/^[1-9][0-9]{0,18}$/.test(claim.sequence) || BigInt(claim.sequence)>9223372036854775807n) throw Error();
      } catch { reason = 'INVALID_REFERENCE'; }
      if (!reason) {
        try {
          this.publisher.assertReady();
          const work = Promise.resolve().then(() => {
            controller.signal.throwIfAborted(); this.publisher.assertReady();
            return this.publisher.publish(Object.freeze({conversationId:claim.conversationId,sequence:claim.sequence}),controller.signal);
          });
          this.outstanding = work;
          void work.then(() => { this.outstanding=undefined; }, () => { this.outstanding=undefined; });
          await bounded(() => work);
          this.publisher.assertReady();
        } catch { reason = 'PUBLICATION_UNAVAILABLE'; }
      }
      // Timeout cannot start new cleanup/settlement SQL. Durable claim survives restart.
      controller.signal.throwIfAborted();
      return await transaction(async client => {
        await bounded(() => client.query('SELECT 1 FROM chat_redaction_handoff WHERE conversation_id=$1 AND sequence=$2 FOR UPDATE',[claim.conversationId,claim.sequence]));
        this.publisher.assertReady();
        const current = await bounded(() => client.query(`SELECT 1 FROM chat_redaction_retry r JOIN chat_redaction_handoff h USING(conversation_id,sequence)
          WHERE conversation_id=$1 AND sequence=$2 AND claim_id=$3 AND r.quarantined_at IS NULL
          AND h.published_at IS NULL AND r.next_attempt_at>clock_timestamp()`,[claim.conversationId,claim.sequence,claim.claim]));
        if (!current.rowCount) throw Error('Relay unavailable');
        if (!reason) {
          await bounded(() => client.query('UPDATE chat_redaction_handoff SET published_at=clock_timestamp() WHERE conversation_id=$1 AND sequence=$2',[claim.conversationId,claim.sequence]));
          this.publisher.assertReady();
          return 'published' as const;
        }
        const quarantine = reason==='INVALID_REFERENCE' || claim.attempts===3;
        await bounded(() => client.query(`UPDATE chat_redaction_retry SET failure_reason=$4,
          next_attempt_at=clock_timestamp()+($5::integer*interval '1 second'),
          quarantined_at=CASE WHEN $6 THEN clock_timestamp() ELSE NULL END
          WHERE conversation_id=$1 AND sequence=$2 AND claim_id=$3`,
          [claim.conversationId,claim.sequence,claim.claim,reason,2**(claim.attempts-1),quarantine]));
        this.publisher.assertReady();
        return quarantine ? 'quarantined' as const : 'retry' as const;
      });
    } catch { throw Error('Redaction relay unavailable'); }
    finally { clearTimeout(timer); controller.abort(); this.running = false; }
  }
}
