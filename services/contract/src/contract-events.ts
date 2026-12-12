import type { PoolClient } from "pg";
export type EventType = "contract.activated" | "contract.completed";
export type DomainEvent = Readonly<{
  eventId: string;
  eventType: EventType;
  schemaVersion: 1;
  producer: "contract";
  aggregateId: string;
  aggregateVersion: number;
  correlationId: string;
  occurredAt: string;
  data: Record<string, unknown>;
}>;
const uuid = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const revision = (v: unknown) =>
  typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 2147483647;
export function validateDomainEvent(input: unknown): DomainEvent {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw Error("Invalid Contract event");
  const e = input as DomainEvent,
    d = e.data;
  if (
    Object.keys(e).sort().join(",") !==
      "aggregateId,aggregateVersion,correlationId,data,eventId,eventType,occurredAt,producer,schemaVersion" ||
    !uuid(e.eventId) ||
    !uuid(e.aggregateId) ||
    !uuid(e.correlationId) ||
    !revision(e.aggregateVersion) ||
    e.schemaVersion !== 1 ||
    e.producer !== "contract" ||
    typeof e.occurredAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(e.occurredAt) ||
    !Number.isFinite(Date.parse(e.occurredAt)) ||
    new Date(e.occurredAt).toISOString() !== e.occurredAt ||
    !d ||
    typeof d !== "object" ||
    Array.isArray(d)
  )
    throw Error("Invalid Contract event");
  const keys = [
    "assignmentId",
    "contractId",
    "publisherAccountId",
    "workerAccountId",
    "acceptedContractRevision",
    "revision",
  ];
  if (e.eventType === "contract.completed")
    keys.push(
      "submissionId",
      "submissionRevision",
      "approvalReference",
      "approvedAt",
    );
  else if (e.eventType !== "contract.activated")
    throw Error("Unregistered Contract event");
  if (
    Object.keys(d).sort().join(",") !== keys.sort().join(",") ||
    d.assignmentId !== e.aggregateId ||
    ![
      d.assignmentId,
      d.contractId,
      d.publisherAccountId,
      d.workerAccountId,
    ].every(uuid) ||
    d.publisherAccountId === d.workerAccountId ||
    !revision(d.acceptedContractRevision) ||
    d.revision !== e.aggregateVersion
  )
    throw Error("Invalid Contract binding");
  if (
    e.eventType === "contract.completed" &&
    (!uuid(d.submissionId) ||
      !uuid(d.approvalReference) ||
      !revision(d.submissionRevision) ||
      typeof d.approvedAt !== "string" ||
      !Number.isFinite(Date.parse(d.approvedAt)) ||
      new Date(d.approvedAt).toISOString() !== d.approvedAt)
  )
    throw Error("Exact approval required");
  return Object.freeze({ ...e, data: Object.freeze({ ...d }) });
}
export interface ContractEventAuthority {
  // Reviewed local current-policy assertion + exact funding/readiness or exact
  // durable Operations approval. Acceptance alone supplies NONE of these facts.
  assertConfirmedTransition(event: DomainEvent): void;
}
const denied: ContractEventAuthority = Object.freeze({
  assertConfirmedTransition() {
    throw Error("Contract lifecycle policy not approved");
  },
});
// Candidate wire/transition port only. No accepting runtime or acceptance trigger.
// Called ONLY inside the owner's actual lifecycle transaction, never a new pool.
export async function writeContractEvent(
  tx: PoolClient,
  input: unknown,
  authority: ContractEventAuthority = denied,
): Promise<void> {
  const e = validateDomainEvent(input);
  const assertCurrent = () => {
    const result: unknown = authority.assertConfirmedTransition(e);
    if (result !== undefined) {
      if (typeof (result as { then?: unknown })?.then === "function")
        void Promise.resolve(result).catch(() => {});
      throw Error("Local transition proof required");
    }
  };
  assertCurrent();
  const control = (
    await tx.query(
      "SELECT enabled,retained_record_limit FROM contract_event_control WHERE id=true FOR UPDATE",
    )
  ).rows[0];
  if (!control?.enabled || !control.retained_record_limit)
    throw Error("Contract event admission disabled");
  const original = (
    await tx.query(
      "SELECT publisher_id,worker_id,id,assignment_id FROM accepted_contract WHERE assignment_id=$1 FOR SHARE",
      [e.aggregateId],
    )
  ).rows[0];
  if (
    !original ||
    original.id !== e.data.contractId ||
    original.publisher_id !== e.data.publisherAccountId ||
    original.worker_id !== e.data.workerAccountId ||
    e.data.acceptedContractRevision !== 1
  )
    throw Error("Original accepted Contract mismatch");
  // Revalidate authority after both database lock acquisitions.
  assertCurrent();
  const prior = (
    await tx.query("SELECT * FROM contract_event_outbox WHERE event_id=$1", [
      e.eventId,
    ])
  ).rows[0];
  if (prior) {
    const expected = JSON.stringify(Object.entries(e.data).sort()),
      actual = JSON.stringify(Object.entries(prior.data).sort());
    if (
      prior.event_type !== e.eventType ||
      prior.aggregate_id !== e.aggregateId ||
      prior.aggregate_version !== e.aggregateVersion ||
      prior.correlation_id !== e.correlationId ||
      prior.occurred_at.toISOString() !== e.occurredAt ||
      expected !== actual
    )
      throw Error("Changed event identity");
    return;
  }
  if (
    (await tx.query("SELECT count(*)::integer AS n FROM contract_event_outbox"))
      .rows[0].n >= control.retained_record_limit
  )
    throw Error("Contract event capacity denied");
  // Revalidate after asynchronous reads, immediately before mutation.
  assertCurrent();
  await tx.query(
    "INSERT INTO contract_event_outbox(event_id,event_type,aggregate_id,aggregate_version,correlation_id,occurred_at,data) VALUES($1,$2,$3,$4,$5,$6,$7)",
    [
      e.eventId,
      e.eventType,
      e.aggregateId,
      e.aggregateVersion,
      e.correlationId,
      e.occurredAt,
      e.data,
    ],
  );
}
