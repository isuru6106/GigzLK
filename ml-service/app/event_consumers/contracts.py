"""Exact reference-only event contracts; producer registration is not authority."""

import hashlib
import inspect
import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID


class Unavailable(RuntimeError):
    pass


def local_result(value):
    """Locked authority ports may neither await nor return truthy denial values."""
    if inspect.iscoroutine(value):
        value.close()
        raise Unavailable("Awaitable authority is not a locked local assertion")
    if value is not None:
        raise Unavailable("Local assertion did not authorize")


class Conflict(RuntimeError):
    pass


def identifier(value):
    if not isinstance(value, str) or str(UUID(value)) != value:
        raise ValueError("Canonical UUID required")
    return value


def revision(value):
    if type(value) is not int or not 1 <= value <= 9223372036854775807:
        raise ValueError("Invalid revision")
    return value


def exact(value, keys):
    if not isinstance(value, dict) or set(value) != set(keys):
        raise ValueError("Unexpected fields")


def canonical(value):
    return json.dumps(
        value,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
    )


def digest(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON field")
        result[key] = value
    return result


@dataclass(frozen=True)
class SourceKey:
    domain: str
    kind: str
    id: str
    owner: str

    def __post_init__(self):
        if (self.domain, self.kind) not in {
            ("marketplace", "job"),
            ("user", "worker"),
            ("reviews", "review"),
            ("payment", "payment"),
        }:
            raise ValueError("Unregistered source domain")
        identifier(self.id)
        identifier(self.owner)


@dataclass(frozen=True)
class Event:
    producer: str
    id: str
    type: str
    source: SourceKey
    revision: int
    purposes: tuple[str, ...]
    fingerprint: str


def decode(raw: bytes) -> Event:
    if not isinstance(raw, bytes) or not 1 <= len(raw) <= 32768:
        raise ValueError("Invalid event size")
    value = json.loads(
        raw.decode("utf-8", errors="strict"),
        object_pairs_hook=_pairs,
        parse_constant=lambda _: (_ for _ in ()).throw(ValueError("Invalid number")),
    )
    exact(
        value,
        (
            "eventId",
            "eventType",
            "schemaVersion",
            "producer",
            "aggregateId",
            "aggregateVersion",
            "correlationId",
            "occurredAt",
            "data",
        ),
    )
    identifier(value["eventId"])
    identifier(value["aggregateId"])
    identifier(value["correlationId"])
    if type(value["schemaVersion"]) is not int or value["schemaVersion"] != 1:
        raise ValueError("Unsupported schema")
    rev = revision(value["aggregateVersion"])
    if rev > 2147483647:
        raise ValueError("Transport revision exceeds reviewed interoperable range")
    stamp = value["occurredAt"]
    if not isinstance(stamp, str) or not re.fullmatch(
        r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z", stamp
    ):
        raise ValueError("Invalid event time")
    datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    data = value["data"]
    if value["eventType"] == "job.published" and value["producer"] == "marketplace":
        exact(data, ("jobId", "publisherAccountId", "revision"))
        if (
            data["jobId"] != value["aggregateId"]
            or revision(data["revision"]) != rev
            or rev > 2147483647
        ):
            raise ValueError("Job binding mismatch")
        source = SourceKey(
            "marketplace", "job", data["jobId"], data["publisherAccountId"]
        )
        purposes = ("embedding", "job_quality")
    elif (
        value["eventType"] == "ml.processing.requested"
        and value["producer"] == "ml-service"
    ):
        # NEW MEMBER 4 CANDIDATE ONLY. No peer producer or live topic is claimed.
        exact(
            data,
            (
                "sourceDomain",
                "entityKind",
                "sourceId",
                "sourceRevision",
                "ownerAccountId",
                "purposes",
            ),
        )
        if (
            data["sourceId"] != value["aggregateId"]
            or revision(data["sourceRevision"]) != rev
        ):
            raise ValueError("Source binding mismatch")
        source = SourceKey(
            data["sourceDomain"],
            data["entityKind"],
            data["sourceId"],
            data["ownerAccountId"],
        )
        allowed = {
            "job": {"embedding", "job_quality", "fair_pay", "risk"},
            "worker": {"embedding", "risk"},
            "review": {"sentiment", "review_risk"},
            "payment": {"fair_pay", "risk"},
        }[source.kind]
        values = data["purposes"]
        if (
            not isinstance(values, list)
            or not values
            or any(type(p) is not str or p not in allowed for p in values)
            or len(values) != len(set(values))
        ):
            raise ValueError("Invalid processing purposes")
        purposes = tuple(sorted(values))
    else:
        raise ValueError("Unregistered event contract")
    return Event(
        value["producer"],
        value["eventId"],
        value["eventType"],
        source,
        rev,
        purposes,
        digest(canonical(value)),
    )


@dataclass(frozen=True)
class Grant:
    service: str
    issuer: str
    id: str
    version: int
    audience: str
    epoch: str
    expires_at: datetime

    def __post_init__(self):
        identifier(self.id)
        identifier(self.epoch)
        revision(self.version)
        if (
            self.audience != "ml-event-processing"
            or not self.service
            or not self.issuer
            or self.expires_at.tzinfo is None
        ):
            raise ValueError("Invalid processing grant")


@dataclass(frozen=True)
class Snapshot:
    source: SourceKey
    revision: int
    policy_revision: str
    visibility: str
    payload_json: str

    def __post_init__(self):
        revision(self.revision)
        if (
            not self.policy_revision
            or len(self.policy_revision) > 200
            or self.visibility
            not in {"VISIBLE", "HIDDEN", "DELETED", "PRIVATE_ML_APPROVED"}
        ):
            raise ValueError("Invalid source snapshot")
        if (
            not isinstance(self.payload_json, str)
            or len(self.payload_json.encode("utf-8")) > 131072
        ):
            raise ValueError("Invalid source payload")
        value = json.loads(self.payload_json, object_pairs_hook=_pairs)
        if canonical(value) != self.payload_json:
            raise ValueError("Canonical snapshot required")
        if self.visibility in {"HIDDEN", "DELETED"} and value != {}:
            raise ValueError("Hidden source must omit private payload")


class DeniedGate:
    def assert_current(self):
        raise Unavailable("Consumer runtime is disabled pending Phase 2 sign-off")


class DeniedAuthority:
    def admit(self, event):
        raise Unavailable("Source/producer authority unavailable")


class DeniedSources:
    def resolve(self, event, purpose):
        raise Unavailable("Authoritative source adapter unavailable")


class BoundAuthority:
    """Retain immutable admission identity; each assertion must be local and synchronous."""

    def __init__(self, admission, event):
        self.event = event
        self._verify = admission.verify
        self._require = admission.require
        self.grant = self._verify()
        if not isinstance(self.grant, Grant):
            raise Unavailable("Invalid admission")
        self.check()

    def check(self, snapshot=None, purpose=None):
        if self._verify() != self.grant or datetime.now(UTC) >= self.grant.expires_at:
            raise Unavailable("Admission changed or expired")
        local_result(self._require(self.event, snapshot, purpose))
        if self._verify() != self.grant or datetime.now(UTC) >= self.grant.expires_at:
            raise Unavailable("Admission changed or expired")


def stored_event(row):
    """Reconstruct the immutable accepted binding, never a caller-supplied ticket."""
    return Event(
        row["producer"],
        str(row["event_id"]),
        row["event_type"],
        SourceKey(
            row["domain"], row["kind"], str(row["source_id"]), str(row["owner_id"])
        ),
        row["revision"],
        tuple(row["purposes"]),
        row["fingerprint"],
    )
