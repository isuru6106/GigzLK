"""Explicit dependency injection only; application startup never activates consumers."""

import ssl
from dataclasses import dataclass
from time import monotonic, sleep

from .contracts import (
    BoundAuthority,
    DeniedAuthority,
    DeniedGate,
    DeniedSources,
    Snapshot,
    Unavailable,
    decode,
    local_result,
    stored_event,
)
from .prewarmed import PersistentProcessor


@dataclass(frozen=True)
class TopicBinding:
    topic: str
    producer: str
    event_types: tuple[str, ...]

    def __post_init__(self):
        if not self.topic or len(self.topic) > 249 or not self.event_types:
            raise ValueError("Explicit reviewed topic binding required")
        if (self.producer, self.event_types) not in {
            ("marketplace", ("job.published",)),
            ("ml-service", ("ml.processing.requested",)),
        }:
            raise ValueError("Unregistered producer/type binding")


class Ingress:
    def __init__(self, store, binding, gate=None, authority=None):
        self.store, self.binding = store, binding
        self.gate = gate or DeniedGate()
        self.authority = authority or DeniedAuthority()

    def receive(self, record):
        local_result(self.gate.assert_current())
        if (
            record.topic != self.binding.topic
            or type(record.partition) is not int
            or record.partition < 0
            or type(record.offset) is not int
            or record.offset < 0
        ):
            raise ValueError("Invalid Kafka coordinates")
        event = decode(record.value)
        if (
            event.producer != self.binding.producer
            or event.type not in self.binding.event_types
            or record.key != event.source.id.encode("ascii")
        ):
            raise ValueError("Producer/topic/partition-key mismatch")
        bound = BoundAuthority(self.authority.admit(event), event)
        return self.store.accept(
            event, record.topic, record.partition, record.offset, bound
        )


class KafkaReceiver:
    """Manual offset ACK follows durable inbox commit; malformed events halt processing."""

    def __init__(self, client, ingress):
        self.client, self.ingress = client, ingress

    @classmethod
    def connect(cls, *, bootstrap_servers, group_id, ingress, ssl_context):
        local_result(
            ingress.gate.assert_current()
        )  # before importing/connecting any network client
        if (
            ssl_context is None
            or not ssl_context.check_hostname
            or ssl_context.verify_mode != ssl.CERT_REQUIRED
            or not group_id
        ):
            raise Unavailable("Verified TLS and explicit consumer group required")
        from kafka import KafkaConsumer

        client = KafkaConsumer(
            ingress.binding.topic,
            bootstrap_servers=bootstrap_servers,
            group_id=group_id,
            enable_auto_commit=False,
            auto_offset_reset="earliest",
            security_protocol="SSL",
            ssl_context=ssl_context,
            max_poll_records=1,
            bootstrap_timeout_ms=3000,
            request_timeout_ms=15000,
            session_timeout_ms=10000,
        )
        return cls(client, ingress)

    def once(self, timeout_ms=1000):
        local_result(self.ingress.gate.assert_current())
        from kafka import OffsetAndMetadata, TopicPartition

        records = self.client.poll(timeout_ms=timeout_ms, max_records=1)
        for partition, batch in records.items():
            for record in batch:
                try:
                    self.ingress.receive(record)
                    local_result(self.ingress.gate.assert_current())
                    self.client.commit(
                        {
                            TopicPartition(
                                record.topic, record.partition
                            ): OffsetAndMetadata(record.offset + 1, "")
                        }
                    )
                except Exception:
                    # poll advances the local cursor even without committing. Rewind
                    # before propagation so a caller cannot accidentally skip poison.
                    self.client.seek(partition, record.offset)
                    raise
                return True
        return False


class Worker:
    def __init__(
        self, store, *, gate=None, authority=None, sources=None, processor=None
    ):
        self.store = store
        self.gate = gate or DeniedGate()
        self.authority = authority or DeniedAuthority()
        self.sources = sources or DeniedSources()
        self.processor = processor or PersistentProcessor()

    def once(self, *, lease_ms, retry_ms):
        local_result(self.gate.assert_current())
        if type(self.processor) is PersistentProcessor:
            self.processor.assert_ready(require_capacity=True)
        ticket = self.store.claim(lease_ms)
        if ticket is None:
            return False
        row = ticket["event"]
        event = stored_event(row)
        try:
            bound = BoundAuthority(self.authority.admit(event), event)
            snapshot = self.sources.resolve(event, ticket["purpose"])
            if not isinstance(snapshot, Snapshot) or snapshot.source != event.source:
                raise Unavailable("Independently resolved source binding required")
            bound.check(snapshot, ticket["purpose"])
            if snapshot.revision < event.revision:
                raise Unavailable("Source replica has not reached the event revision")
            # No private payload/model processing for tombstones or a stale event.
            processed = None
            if snapshot.revision == event.revision and snapshot.visibility not in {
                "HIDDEN",
                "DELETED",
            }:
                processed = self.processor.process(snapshot, ticket["purpose"])
            local_result(self.gate.assert_current())
            bound.check(snapshot, ticket["purpose"])
            self.store.finish(ticket, event, snapshot, processed, bound)
        except Exception:
            # Conditional retry cannot resurrect terminal work after a lost ACK.
            self.store.retry(ticket, retry_ms)
            raise
        return True

    def run(self, stop, *, lease_ms, retry_ms, idle_ms):
        if type(idle_ms) is not int or not 1 <= idle_ms <= 60000:
            raise ValueError("Explicit bounded idle delay required")
        try:
            while not stop():
                started = monotonic()
                worked = self.once(lease_ms=lease_ms, retry_ms=retry_ms)
                if not worked:
                    sleep(max(0, idle_ms / 1000 - (monotonic() - started)))
        finally:
            self.close()

    def close(self):
        close = getattr(self.processor, "close", None)
        if callable(close):
            close()


# Code capability only. Normal startup still has no bindings or approval.
# Rollback False is checked afresh by the explicit activation composition.
DOMAIN_ATTACHMENT_READY = True


def start(
    configuration=None, *, language_thresholds=None, policy_approval=None, **bindings
):
    # No environment-variable escape hatch, implicit profile or accepting default.
    if DOMAIN_ATTACHMENT_READY is not True or configuration is None:
        DeniedGate().assert_current()
    from .activation import activate

    return activate(
        configuration,
        language_thresholds=language_thresholds,
        policy_approval=policy_approval,
        **bindings,
    )
