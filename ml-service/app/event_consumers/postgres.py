"""Owned ML inbox and version-fenced publication; no peer database access."""

from uuid import uuid4

from .contracts import (
    BoundAuthority,
    Conflict,
    Unavailable,
    canonical,
    digest,
    local_result,
    stored_event,
)


class PostgresStore:
    def __init__(self, connection, gate, *, statement_timeout_ms, lock_timeout_ms):
        if (
            type(statement_timeout_ms) is not int
            or type(lock_timeout_ms) is not int
            or not 1 <= lock_timeout_ms <= statement_timeout_ms <= 60000
        ):
            raise ValueError("Explicit bounded SQL and lock budgets required")
        self.statement_timeout_ms = statement_timeout_ms
        self.lock_timeout_ms = lock_timeout_ms
        self.db = connection
        self._assert_gate = gate.assert_current

    def _current(self):
        local_result(self._assert_gate())

    def _budgets(self):
        self.db.execute(
            "SELECT set_config('statement_timeout',%s,true),set_config('lock_timeout',%s,true)",
            (str(self.statement_timeout_ms), str(self.lock_timeout_ms)),
        )

    def _enabled(self):
        row = self.db.execute(
            "SELECT enabled FROM ml_consumer.control WHERE id=true FOR SHARE"
        ).fetchone()
        if not row or not row["enabled"]:
            raise Unavailable("Database consumer gate disabled")

    def _idle(self):
        self._current()
        # ACK must follow our COMMITTED transaction, never an enclosing transaction.
        from psycopg.pq import TransactionStatus

        if self.db.info.transaction_status != TransactionStatus.IDLE:
            raise Unavailable("Consumer store owns its transaction")

    def assert_registration(self):
        """Readiness only; never enables admission or changes retained capacity."""
        self._idle()
        with self.db.transaction():
            self._budgets()
            self._enabled()
            row = self.db.execute(
                "SELECT retained_limit FROM ml_consumer.control WHERE id=true"
            ).fetchone()
            if not row or not row["retained_limit"]:
                raise Unavailable("Database consumer capacity unavailable")
            self._current()

    def accept(self, event, topic, partition, offset, bound):
        if not isinstance(bound, BoundAuthority) or bound.event != event:
            raise Unavailable("Admission does not bind this event")
        self._idle()
        with self.db.transaction():
            self._budgets()
            control = self.db.execute(
                "SELECT enabled,retained_limit FROM ml_consumer.control WHERE id=true FOR UPDATE"
            ).fetchone()
            self._current()
            bound.check()
            if not control or not control["enabled"]:
                raise Unavailable("Database consumer gate disabled")
            old = self.db.execute(
                "SELECT fingerprint,topic FROM ml_consumer.inbox WHERE producer=%s AND event_id=%s",
                (event.producer, event.id),
            ).fetchone()
            if old:
                if old["fingerprint"] != event.fingerprint or old["topic"] != topic:
                    raise Conflict(
                        "Conflicting event identity; original evidence retained"
                    )
                return "DUPLICATE"
            if (
                not control
                or not control["enabled"]
                or self.db.execute(
                    "SELECT count(*) AS n FROM ml_consumer.inbox"
                ).fetchone()["n"]
                >= control["retained_limit"]
            ):
                raise Unavailable("Consumer retained capacity unavailable")
            key = event.source
            self.db.execute(
                "INSERT INTO ml_consumer.sources(domain,kind,source_id,owner_id,revision) VALUES(%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                (key.domain, key.kind, key.id, key.owner, event.revision),
            )
            source = self.db.execute(
                "SELECT owner_id,revision,deleted FROM ml_consumer.sources WHERE domain=%s AND kind=%s AND source_id=%s FOR UPDATE",
                (key.domain, key.kind, key.id),
            ).fetchone()
            bound.check()
            if str(source["owner_id"]) != key.owner:
                raise Conflict(
                    "Source ownership changed without a reviewed transfer contract"
                )
            if event.revision > source["revision"]:
                self.db.execute(
                    "UPDATE ml_consumer.sources SET revision=%s WHERE domain=%s AND kind=%s AND source_id=%s",
                    (event.revision, key.domain, key.kind, key.id),
                )
                self.db.execute(
                    "DELETE FROM ml_consumer.results WHERE domain=%s AND kind=%s AND source_id=%s",
                    (key.domain, key.kind, key.id),
                )
            from psycopg.types.json import Jsonb

            bound.check()
            self.db.execute(
                "INSERT INTO ml_consumer.inbox(producer,event_type,event_id,fingerprint,topic,partition,kafka_offset,domain,kind,source_id,owner_id,revision,purposes) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                (
                    event.producer,
                    event.type,
                    event.id,
                    event.fingerprint,
                    topic,
                    partition,
                    offset,
                    key.domain,
                    key.kind,
                    key.id,
                    key.owner,
                    event.revision,
                    Jsonb(list(event.purposes)),
                ),
            )
            for purpose in event.purposes:
                self.db.execute(
                    "INSERT INTO ml_consumer.work(id,producer,event_id,purpose) VALUES(%s,%s,%s,%s)",
                    (str(uuid4()), event.producer, event.id, purpose),
                )
            bound.check()
            self._current()
        return "ACCEPTED"

    def claim(self, lease_ms):
        if type(lease_ms) is not int or not 100 <= lease_ms <= 3600000:
            raise ValueError("Explicit bounded inference lease required")
        self._idle()
        with self.db.transaction():
            self._budgets()
            self._enabled()
            row = self.db.execute(
                """UPDATE ml_consumer.work SET state='CLAIMED',claim_id=%s,
                lease_until=clock_timestamp()+%s*interval '1 millisecond',attempts=attempts+1
                WHERE id=(SELECT id FROM ml_consumer.work WHERE next_attempt<=clock_timestamp()
                AND (state='PENDING' OR state='CLAIMED' AND lease_until<=clock_timestamp())
                ORDER BY next_attempt,id FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *""",
                (str(uuid4()), lease_ms),
            ).fetchone()
            self._current()
            if not row:
                return None
            event = self.db.execute(
                "SELECT * FROM ml_consumer.inbox WHERE producer=%s AND event_id=%s",
                (row["producer"], row["event_id"]),
            ).fetchone()
            return {**row, "event": event}

    def finish(self, ticket, event, snapshot, processed, bound):
        if not isinstance(bound, BoundAuthority) or bound.event != event:
            raise Unavailable("Admission does not bind this event")
        self._idle()
        key = event.source
        with self.db.transaction():
            self._budgets()
            self._enabled()
            source = self.db.execute(
                "SELECT owner_id,revision,deleted FROM ml_consumer.sources WHERE domain=%s AND kind=%s AND source_id=%s FOR UPDATE",
                (key.domain, key.kind, key.id),
            ).fetchone()
            row = self.db.execute(
                "SELECT state,claim_id,producer,event_id,purpose,lease_until>clock_timestamp() AS fresh FROM ml_consumer.work WHERE id=%s FOR UPDATE",
                (ticket["id"],),
            ).fetchone()
            bound.check(snapshot, ticket["purpose"])
            self._current()
            if (
                not row
                or row["state"] != "CLAIMED"
                or row["claim_id"] != ticket["claim_id"]
                or not row["fresh"]
            ):
                raise Unavailable("Stale worker ticket")
            if (
                not source
                or str(source["owner_id"]) != key.owner
                or snapshot.source != key
            ):
                raise Conflict("Source ownership mismatch")
            if snapshot.revision < event.revision:
                raise Unavailable("Source revision has not caught up")
            original = self.db.execute(
                "SELECT * FROM ml_consumer.inbox WHERE producer=%s AND event_id=%s",
                (row["producer"], row["event_id"]),
            ).fetchone()
            if (
                stored_event(original) != event
                or row["purpose"] != ticket["purpose"]
                or row["purpose"] not in event.purposes
            ):
                raise Conflict("Claim cannot be rebound to another event or purpose")
            withdrawn = source["deleted"] or snapshot.visibility in {
                "HIDDEN",
                "DELETED",
            }
            if withdrawn:
                # A current authorized withdrawal applies even when this event is
                # older than the snapshot. Purge all purposes before classifying
                # stale work, retaining the highest revision and sticky deletion.
                if snapshot.visibility in {"HIDDEN", "DELETED"}:
                    self.db.execute(
                        "UPDATE ml_consumer.sources SET revision=GREATEST(revision,%s),deleted=deleted OR %s WHERE domain=%s AND kind=%s AND source_id=%s",
                        (
                            snapshot.revision,
                            snapshot.visibility == "DELETED",
                            key.domain,
                            key.kind,
                            key.id,
                        ),
                    )
                self.db.execute(
                    "DELETE FROM ml_consumer.results WHERE domain=%s AND kind=%s AND source_id=%s",
                    (key.domain, key.kind, key.id),
                )
            state = "DONE"
            if (
                source["revision"] > snapshot.revision
                or snapshot.revision != event.revision
            ):
                state = "STALE"
            elif not withdrawn:
                if processed is None:
                    raise Unavailable("Missing result")
                fingerprint = digest(
                    canonical([snapshot.payload_json, snapshot.policy_revision])
                )
                previous = self.db.execute(
                    "SELECT revision,source_fingerprint,result FROM ml_consumer.results WHERE domain=%s AND kind=%s AND source_id=%s AND purpose=%s",
                    (key.domain, key.kind, key.id, ticket["purpose"]),
                ).fetchone()
                from psycopg.types.json import Jsonb

                if (
                    previous
                    and previous["revision"] == snapshot.revision
                    and (
                        previous["source_fingerprint"] != fingerprint
                        or previous["result"] != processed.value
                    )
                ):
                    raise Conflict(
                        "Same source revision has different authorized evidence"
                    )
                bound.check(snapshot, ticket["purpose"])
                self.db.execute(
                    """INSERT INTO ml_consumer.results(domain,kind,source_id,purpose,owner_id,revision,policy_revision,source_fingerprint,result,embedding)
                    VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s::public.vector)
                    ON CONFLICT(domain,kind,source_id,purpose) DO UPDATE SET owner_id=EXCLUDED.owner_id,
                    revision=EXCLUDED.revision,policy_revision=EXCLUDED.policy_revision,source_fingerprint=EXCLUDED.source_fingerprint,
                    result=EXCLUDED.result,embedding=EXCLUDED.embedding,updated_at=clock_timestamp()""",
                    (
                        key.domain,
                        key.kind,
                        key.id,
                        ticket["purpose"],
                        key.owner,
                        snapshot.revision,
                        snapshot.policy_revision,
                        fingerprint,
                        Jsonb(processed.value),
                        processed.vector,
                    ),
                )
            bound.check(snapshot, ticket["purpose"])
            self._current()
            changed = self.db.execute(
                "UPDATE ml_consumer.work SET state=%s,claim_id=NULL,lease_until=NULL WHERE id=%s AND state='CLAIMED' AND claim_id=%s AND lease_until>clock_timestamp()",
                (state, ticket["id"], ticket["claim_id"]),
            )
            if changed.rowcount != 1:
                raise Unavailable("Expired settlement ticket; transaction rolled back")
        return state

    def retry(self, ticket, delay_ms):
        if type(delay_ms) is not int or not 1 <= delay_ms <= 3600000:
            raise ValueError("Explicit retry delay required")
        self._idle()
        with self.db.transaction():
            self._budgets()
            self._enabled()
            # Lost COMMIT ACK cannot resurrect DONE/STALE work or a newer claim.
            self.db.execute(
                "UPDATE ml_consumer.work SET state='PENDING',claim_id=NULL,lease_until=NULL,next_attempt=clock_timestamp()+%s*interval '1 millisecond' WHERE id=%s AND state='CLAIMED' AND claim_id=%s",
                (delay_ms, ticket["id"], ticket["claim_id"]),
            )
            self._current()
