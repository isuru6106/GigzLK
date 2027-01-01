"""Explicit non-production host attachment; no remote grant or source API invented.

Accepting authority/source/readiness ports require owner review. Normal FastAPI
startup never calls this composition; selecting a profile cannot supply them.
"""

import os
import re
import ssl
from dataclasses import dataclass

from .contracts import DeniedGate, Snapshot, Unavailable, local_result
from .prewarmed import PersistentProcessor
from .runtime import Ingress, KafkaReceiver, TopicBinding, Worker


@dataclass(frozen=True)
class ConsumerConfiguration:
    profile: str = "DISABLED"
    environment: str = ""
    enabled: bool = False
    brokers: tuple[str, ...] = ()
    group: str = ""
    poll_ms: int = 1000
    lease_ms: int = 30000
    retry_ms: int = 1000
    idle_ms: int = 100

    def require_enabled(self):
        if (
            self.profile != "REVIEWED_NON_PRODUCTION"
            or self.environment not in {"test", "development"}
            or os.environ.get("ML_ENVIRONMENT") == "production"
            or os.environ.get("NODE_ENV") == "production"
            or self.enabled is not True
            or not isinstance(self.brokers, tuple)
            or not self.brokers
            or not isinstance(self.group, str)
            or not re.fullmatch(r"[A-Za-z0-9._-]{1,249}", self.group)
        ):
            raise Unavailable("Reviewed consumer configuration unavailable")
        for broker in self.brokers:
            if (
                not isinstance(broker, str)
                or len(broker) > 255
                or not re.fullmatch(r"[A-Za-z0-9.-]+:[0-9]{1,5}", broker)
                or not 1 <= int(broker.rsplit(":", 1)[1]) <= 65535
            ):
                raise ValueError("Explicit broker address required")
        for value, lower, upper in (
            (self.poll_ms, 1, 1000),
            (self.lease_ms, 1, 60000),
            (self.retry_ms, 1, 60000),
            (self.idle_ms, 1, 1000),
        ):
            if type(value) is not int or not lower <= value <= upper:
                raise ValueError("Bounded consumer budget required")


class AttachmentGate:
    def __init__(self, configuration, authority):
        if type(configuration) is not ConsumerConfiguration:
            raise Unavailable("Immutable consumer configuration required")
        self._configuration = configuration
        # Retain an independently reviewed local method, never a boolean grant.
        self._check = (authority or DeniedGate()).assert_current
        self.assert_current()

    def assert_current(self):
        self._configuration.require_enabled()
        local_result(self._check())


class ReviewedSources:
    """Validate existing Snapshot contract around independent source resolution.

    The supplied port owns authenticated source retrieval and current owner/policy
    checks. No peer database reads, guessed endpoint or review-text logging.
    """

    def __init__(self, sources, gate):
        self._resolve = sources.resolve
        self._current = gate.assert_current

    def resolve(self, event, purpose):
        local_result(self._current())
        if purpose not in event.purposes:
            raise Unavailable("Unbound processing purpose")
        snapshot = self._resolve(event, purpose)
        local_result(self._current())
        if (
            not isinstance(snapshot, Snapshot)
            or snapshot.source != event.source
            or snapshot.revision < event.revision
            or (
                purpose == "sentiment"
                and snapshot.visibility
                not in {"PRIVATE_ML_APPROVED", "HIDDEN", "DELETED"}
            )
        ):
            raise Unavailable("Authoritative source/policy binding unavailable")
        return snapshot


class ConsumerAttachment:
    def __init__(self, receiver, worker, configuration, gate):
        self.receiver, self.worker = receiver, worker
        self.configuration, self.gate = configuration, gate
        self.closed = False

    def once(self):
        if self.closed:
            raise Unavailable("Consumer attachment closed")
        self.gate.assert_current()
        received = self.receiver.once(timeout_ms=self.configuration.poll_ms)
        worked = self.worker.once(
            lease_ms=self.configuration.lease_ms,
            retry_ms=self.configuration.retry_ms,
        )
        return received or worked

    def run(self, stop):
        # One intake/worker at a time: no shared connection concurrent use. A stop
        # does not ACK unfinished work or erase uncertain/leased identities.
        try:
            while not stop.is_set():
                if not self.once():
                    stop.wait(self.configuration.idle_ms / 1000)
        finally:
            self.close()

    def close(self):
        if self.closed:
            # Retry only owned inference cleanup; never reconnect or resume intake.
            self.worker.close()
        else:
            self.closed = True
            try:
                self.worker.close()
            finally:
                self.receiver.client.close(autocommit=False, timeout_ms=3000)


def attach_consumer(
    configuration,
    *,
    store_factory,
    binding,
    readiness=None,
    authority=None,
    sources=None,
    processor=None,
    ssl_context=None,
    connect=KafkaReceiver.connect,
):
    gate = AttachmentGate(configuration, readiness)
    if (
        not callable(store_factory)
        or not isinstance(binding, TopicBinding)
        or authority is None
        or not callable(getattr(authority, "admit", None))
        or sources is None
        or not callable(getattr(sources, "resolve", None))
        or type(processor) is not PersistentProcessor
        or processor.timeout_ms >= configuration.lease_ms
        or ssl_context is None
        or not ssl_context.check_hostname
        or ssl_context.verify_mode != ssl.CERT_REQUIRED
    ):
        raise Unavailable("Complete reviewed attachment and verified TLS required")
    # Model readiness is separate from registration, session and resource authority.
    # Profile selection never loads a model or supplies a ready worker implicitly.
    processor.assert_ready()
    # Check the SAME independently gated store used for intake/work. This does not
    # enable controls. accept/claim/finish recheck under their existing SQL locks.
    # Construct a new owned store with THIS invocation's gate. Reusing/rebinding a
    # store from another attachment could bypass readiness revocation after waits.
    store = store_factory(gate)
    store.assert_registration()
    gate.assert_current()
    ingress = Ingress(store, binding, gate, authority)
    receiver = connect(
        bootstrap_servers=configuration.brokers,
        group_id=configuration.group,
        ingress=ingress,
        ssl_context=ssl_context,
    )
    try:
        gate.assert_current()
        return ConsumerAttachment(
            receiver,
            Worker(
                store,
                gate=gate,
                authority=authority,
                sources=ReviewedSources(sources, gate),
                processor=processor,
            ),
            configuration,
            gate,
        )
    except Exception:
        receiver.client.close(autocommit=False, timeout_ms=3000)
        raise
