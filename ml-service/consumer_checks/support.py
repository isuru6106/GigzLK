"""Synthetic fixture helpers. Never imported by application runtime."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

from app.event_consumers.contracts import (
    Grant,
    Snapshot,
    Unavailable,
    canonical,
    decode,
)

OWNER = "11111111-1111-4111-8111-111111111111"
SOURCE = "22222222-2222-4222-8222-222222222222"


def envelope(*, version=1, kind="worker", purposes=None, event_id=None):
    domain = {
        "worker": "user",
        "review": "reviews",
        "job": "marketplace",
        "payment": "payment",
    }[kind]
    return dict(
        eventId=event_id or str(uuid4()),
        eventType="ml.processing.requested",
        schemaVersion=1,
        producer="ml-service",
        aggregateId=SOURCE,
        aggregateVersion=version,
        correlationId=str(uuid4()),
        occurredAt="2026-12-12T10:00:00.000Z",
        data=dict(
            sourceDomain=domain,
            entityKind=kind,
            sourceId=SOURCE,
            sourceRevision=version,
            ownerAccountId=OWNER,
            purposes=purposes or ["embedding"],
        ),
    )


def event(**kwargs):
    return decode(canonical(envelope(**kwargs)).encode())


class Gate:
    enabled = True

    def assert_current(self):
        if not self.enabled:
            raise Unavailable("Synthetic fixture gate disabled")


class Admission:
    def __init__(self):
        self.grant = Grant(
            "synthetic-ml",
            "synthetic-issuer",
            str(uuid4()),
            1,
            "ml-event-processing",
            str(uuid4()),
            datetime.now(UTC) + timedelta(minutes=5),
        )
        self.enabled = True
        self.calls = 0

    def verify(self):
        return self.grant

    def require(self, event, snapshot, purpose):
        self.calls += 1
        if not self.enabled or (snapshot and snapshot.source != event.source):
            raise Unavailable("Synthetic source permission denied")


class Authority:
    def __init__(self, admission=None):
        self.admission = admission or Admission()

    def admit(self, event):
        return self.admission


class Sources:
    def __init__(self, payload=None, visibility="VISIBLE", version=None):
        self.payload = (
            payload
            if payload is not None
            else {"text": "Synthetic worker fixture for schema and transport tests"}
        )
        self.visibility, self.version = visibility, version

    def resolve(self, event, purpose):
        return Snapshot(
            event.source,
            self.version or event.revision,
            "synthetic-policy-v1",
            self.visibility,
            canonical(self.payload),
        )


class Encoder:
    def encode(self, text):
        return "[" + ",".join(["1"] + ["0"] * 383) + "]"


def record(value, offset=0):
    e = decode(value)
    return SimpleNamespace(
        topic="synthetic.ml.v1",
        partition=0,
        offset=offset,
        key=e.source.id.encode(),
        value=value,
    )
