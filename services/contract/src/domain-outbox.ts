import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { Producer } from "kafkajs";
import {
  validateDomainEvent,
  type DomainEvent,
  type EventType,
} from "./contract-events";
function current(check: () => void) {
  const value: unknown = check();
  if (value !== undefined) {
    if (typeof (value as { then?: unknown })?.then === "function")
      void Promise.resolve(value).catch(() => {});
    throw Error("Local event authority required");
  }
}
export class KafkaDomainPublisher {
  private readonly send: Producer["send"];
  private readonly topics: Readonly<Record<EventType, string>>;
  private readonly check: () => void;
  constructor(
    producer: Pick<Producer, "send">,
    topics: Record<EventType, string>,
    assertCurrent: () => void,
    private readonly registration?: Readonly<{
      profile: "OWNED_DISPOSABLE_TEST";
      schemaRevision: string;
    }>,
  ) {
    for (const type of ["contract.activated", "contract.completed"] as const)
      if (
        typeof topics[type] !== "string" ||
        !/^[a-zA-Z0-9._-]{1,249}$/.test(topics[type]) ||
        [".", ".."].includes(topics[type])
      )
        throw Error("Explicit topic registration required");
    this.send = producer.send.bind(producer);
    this.topics = Object.freeze({ ...topics });
    this.check = assertCurrent;
    if (registration) this.registration = Object.freeze({ ...registration });
  }
  async publish(input: DomainEvent): Promise<void> {
    const event = validateDomainEvent(input);
    if (
      this.registration?.profile !== "OWNED_DISPOSABLE_TEST" ||
      !this.registration.schemaRevision ||
      process.env.NODE_ENV === "production"
    )
      throw Error("Contract event registration not approved");
    current(this.check);
    const ack = await this.send({
      topic: this.topics[event.eventType],
      acks: -1,
      timeout: 5000,
      messages: [
        {
          key: event.aggregateId,
          value: JSON.stringify(event),
          headers: {
            eventId: event.eventId,
            eventType: event.eventType,
            schemaVersion: "1",
          },
        },
      ],
    });
    if (
      !Array.isArray(ack) ||
      !ack.length ||
      ack.some(
        (record) =>
          record.topicName !== this.topics[event.eventType] ||
          record.errorCode !== 0 ||
          !Number.isInteger(record.partition) ||
          record.partition < 0,
      )
    )
      throw Error("Broker acknowledgement unavailable");
    current(this.check); // Loss of current permission leaves original delivery pending.
  }
}
export class PostgresDomainOutbox {
  private busy = false;
  constructor(
    private readonly pool: Pool,
    private readonly publisher: Pick<KafkaDomainPublisher, "publish">,
    private readonly assertCurrent: () => void,
    private readonly limits: Readonly<{ leaseMs: number; retryMs: number }>,
  ) {
    if (
      !Number.isSafeInteger(limits.leaseMs) ||
      limits.leaseMs < 6000 ||
      limits.leaseMs > 60000 ||
      !Number.isSafeInteger(limits.retryMs) ||
      limits.retryMs < 1 ||
      limits.retryMs > 3600000
    )
      throw Error("Explicit outbox limits required");
    this.limits = Object.freeze({ ...limits });
  }
  async runOnce(): Promise<"EMPTY" | "SENT" | "PENDING"> {
    if (this.busy) throw Error("Outbox already running");
    this.busy = true;
    try {
      current(this.assertCurrent);
      const claim = randomUUID();
      const row = (
        await this.pool.query(
          `UPDATE contract_event_outbox o SET claim_id=$1,lease_until=clock_timestamp()+$2::double precision*interval '1 millisecond',attempts=attempts+1
        WHERE EXISTS (SELECT 1 FROM contract_event_control WHERE id=true AND enabled=true) AND event_id=(SELECT e.event_id FROM contract_event_outbox e WHERE sent_at IS NULL AND next_attempt_at<=clock_timestamp()
        AND (lease_until IS NULL OR lease_until<=clock_timestamp()) AND NOT EXISTS(SELECT 1 FROM contract_event_outbox prior
          WHERE prior.aggregate_id=e.aggregate_id AND prior.sent_at IS NULL AND prior.aggregate_version<e.aggregate_version)
        ORDER BY created_at,event_id FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`,
          [claim, this.limits.leaseMs],
        )
      ).rows[0];
      if (!row) return "EMPTY";
      try {
        if (!(await this.pool.query('SELECT enabled FROM contract_event_control WHERE id=true')).rows[0]?.enabled) throw Error('Event dispatch disabled');
        const event = validateDomainEvent({
          eventId: row.event_id,
          eventType: row.event_type,
          schemaVersion: 1,
          producer: "contract",
          aggregateId: row.aggregate_id,
          aggregateVersion: row.aggregate_version,
          correlationId: row.correlation_id,
          occurredAt: row.occurred_at.toISOString(),
          data: row.data,
        });
        current(this.assertCurrent);
        await this.publisher.publish(event);
        current(this.assertCurrent);
        const ack = await this.pool.query(
          `UPDATE contract_event_outbox SET sent_at=clock_timestamp(),claim_id=NULL,lease_until=NULL
          WHERE event_id=$1 AND claim_id=$2 AND sent_at IS NULL AND lease_until>clock_timestamp()
          AND EXISTS (SELECT 1 FROM contract_event_control WHERE id=true AND enabled=true)`,
          [event.eventId, claim],
        );
        return ack.rowCount === 1 ? "SENT" : "PENDING";
      } catch {
        // No alternate event ID or immediate business retry after ambiguous broker ACK.
        await this.pool
          .query(
            `UPDATE contract_event_outbox SET claim_id=NULL,lease_until=NULL,next_attempt_at=clock_timestamp()+$3::double precision*interval '1 millisecond'
          WHERE event_id=$1 AND claim_id=$2 AND sent_at IS NULL`,
            [row.event_id, claim, this.limits.retryMs],
          )
          .catch(() => {});
        return "PENDING";
      }
    } finally {
      this.busy = false;
    }
  }
}
