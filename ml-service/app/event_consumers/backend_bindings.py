#!/usr/bin/env python3
"""Unmounted owner contracts; metadata/session validity never grant resource rights."""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Protocol

from .activation import activation_policy_digest
from .contracts import Event, Grant, Snapshot, Unavailable, local_result


@dataclass(frozen=True)
class OwnerBinding:
    registration_id: str
    version: int
    issuer: str
    subject: str
    audience: str
    kid: str
    action: str
    purpose: str
    restore_epoch: str
    expires_at: datetime
    session_reference: str | None = None
    account_reference: str | None = None
    invocation_reference: str | None = None

    def __post_init__(self):
        values = (
            self.registration_id,
            self.issuer,
            self.subject,
            self.audience,
            self.kid,
            self.action,
            self.purpose,
            self.restore_epoch,
        )
        if (
            any(
                type(v) is not str
                or not v
                or len(v) > 255
                or any(ord(c) < 33 or ord(c) > 126 for c in v)
                for v in values
            )
            or type(self.version) is not int
            or self.version < 1
            or not isinstance(self.expires_at, datetime)
            or self.expires_at.tzinfo is None
            or any(
                v is not None
                and (
                    type(v) is not str
                    or not 1 <= len(v) <= 255
                    or any(ord(c) < 33 or ord(c) > 126 for c in v)
                )
                for v in (
                    self.session_reference,
                    self.account_reference,
                    self.invocation_reference,
                )
            )
        ):
            raise Unavailable("ML_OWNER_CONFIGURATION")


class OwnerPorts(Protocol):
    """Trusted owner methods, bounded/local and synchronous except snapshot IO.

    Registration MUST verify current issuer/subject/audience/action, authenticated
    proof, registered kid/key validity/retirement and original resource binding.
    None is authorization; metadata equality or returning True is not.
    """

    def registration(self, binding: OwnerBinding) -> None: ...
    def session(self, binding: OwnerBinding) -> None: ...
    def resource(
        self, binding: OwnerBinding, phase: str, snapshot: Snapshot | None, purpose: str
    ) -> None: ...
    def source(
        self, binding: OwnerBinding, snapshot: Snapshot, purpose: str
    ) -> None: ...
    def readiness(self, binding: OwnerBinding) -> None: ...
    def policy(self, binding: OwnerBinding, digest: str) -> None: ...
    def grant(self, binding: OwnerBinding, event: Event) -> Grant: ...
    def snapshot(
        self, binding: OwnerBinding, event: Event, purpose: str
    ) -> Snapshot: ...


class DeniedOwnerPorts:
    def __getattr__(self, _name):
        def deny(*_args):
            raise Unavailable("ML_OWNER_UNAVAILABLE")

        return deny


class BackendBindings:
    """Supply explicitly to reviewed composition only; installs no host or grants."""

    def __init__(self, binding: OwnerBinding, ports: OwnerPorts | None = None):
        if type(binding) is not OwnerBinding:
            raise Unavailable("ML_OWNER_CONFIGURATION")
        self.binding = binding
        owner = ports if ports is not None else DeniedOwnerPorts()
        self._ports = {
            name: getattr(owner, name, None)
            for name in (
                "registration",
                "session",
                "resource",
                "source",
                "readiness",
                "policy",
                "grant",
                "snapshot",
            )
        }
        if any(not callable(method) for method in self._ports.values()):
            raise Unavailable("ML_OWNER_CONFIGURATION")

    def _call(self, name, *args):
        try:
            return self._ports[name](self.binding, *args)
        except Exception:  # noqa: BLE001 - no owner/provider details escape
            raise Unavailable("ML_OWNER_UNAVAILABLE") from None

    def check(self, phase, snapshot=None, purpose=None):
        selected = purpose if purpose is not None else self.binding.purpose
        if selected != self.binding.purpose:
            raise Unavailable("ML_OWNER_SCOPE")
        try:
            if datetime.now(UTC) >= self.binding.expires_at:
                raise Unavailable("ML_OWNER_EXPIRED")
            local_result(self._call("registration"))
            local_result(self._call("readiness"))
            # A session check is a separate denial input, never resource permission.
            if self.binding.session_reference is not None:
                local_result(self._call("session"))
            local_result(self._call("resource", phase, snapshot, selected))
            if snapshot is not None:
                if type(snapshot) is not Snapshot:
                    raise Unavailable("ML_OWNER_SNAPSHOT")
                local_result(self._call("source", snapshot, selected))
            if datetime.now(UTC) >= self.binding.expires_at:
                raise Unavailable("ML_OWNER_EXPIRED")
        except Exception:  # noqa: BLE001
            raise Unavailable("ML_OWNER_UNAVAILABLE") from None

    def assert_current(self):
        self.check("READINESS")

    def require_current(self, digest):
        self.check("POLICY")
        if (
            type(digest) is not str
            or len(digest) != 64
            or any(c not in "0123456789abcdef" for c in digest)
        ):
            raise Unavailable("ML_POLICY_UNAVAILABLE")
        try:
            local_result(self._call("policy", digest))
            self.check("POLICY")
        except Exception:  # noqa: BLE001
            raise Unavailable("ML_POLICY_UNAVAILABLE") from None

    def policy_fingerprint(self, thresholds):
        # Reuses exact en/si/si-Latn E5-only canonical fingerprint; no defaults.
        digest = activation_policy_digest(thresholds)
        self.require_current(digest)
        return digest

    def resolve(self, event, purpose):
        self.check("SOURCE_PRE", purpose=purpose)
        snapshot = self._call("snapshot", event, purpose)
        if (
            type(snapshot) is not Snapshot
            or snapshot.source != event.source
            or snapshot.revision < event.revision
        ):
            raise Unavailable("ML_OWNER_SNAPSHOT")
        self.check("SOURCE_POST", snapshot, purpose)
        return snapshot

    def admit(self, event):
        self.check("ADMIT")
        grant = self._call("grant", event)
        if (
            type(grant) is not Grant
            or grant.service != self.binding.subject
            or grant.issuer != self.binding.issuer
            or grant.audience != self.binding.audience
            or grant.epoch != self.binding.restore_epoch
        ):
            raise Unavailable("ML_OWNER_GRANT")
        owner = self

        class Admission:
            def verify(self):
                owner.check("VERIFY")
                if datetime.now(UTC) >= grant.expires_at:
                    raise Unavailable("ML_OWNER_EXPIRED")
                return grant

            def require(self, original, snapshot, purpose):
                if original != event:
                    raise Unavailable("ML_OWNER_SCOPE")
                owner.check("WAIT_INFERENCE_PERSISTENCE", snapshot, purpose)

        return Admission()

    def store_factory(self, factory):
        """Bind the owning store to the supplied activation gate; never rebind one."""
        if not callable(factory):
            raise Unavailable("ML_OWNER_CONFIGURATION")

        def create(gate):
            store = None
            try:
                self.check("STORE_PRE")
                local_result(gate.assert_current())
                store = factory(gate)
                self.check("STORE_POST")
                local_result(gate.assert_current())
                return store
            except Exception:  # noqa: BLE001 - owner details must remain private
                if store is not None:
                    try:
                        store.close()
                    except Exception:  # noqa: BLE001 - cleanup uncertainty is not success
                        raise Unavailable("ML_OWNER_CLEANUP_UNCERTAIN") from None
                raise Unavailable("ML_OWNER_UNAVAILABLE") from None

        return create

    def disclosure(self, snapshots, purpose):
        if not all(
            (
                self.binding.session_reference,
                self.binding.account_reference,
                self.binding.invocation_reference,
            )
        ):
            raise Unavailable("ML_DISCLOSURE_UNAVAILABLE")
        # Capture immutable exact source/revision pool, not request-selected IDs.
        captured = tuple(snapshots)
        if any(type(s) is not Snapshot for s in captured):
            raise Unavailable("ML_OWNER_SNAPSHOT")

        def check():
            self.check("DISCLOSE", purpose=purpose)
            for snapshot in captured:
                if snapshot.visibility in {"HIDDEN", "DELETED"}:
                    raise Unavailable("ML_DISCLOSURE_UNAVAILABLE")
                self.check("DISCLOSE", snapshot, purpose)

        return check

    def select(self, domain, scores, *, language, snapshots, purpose):
        captured = tuple(snapshots)
        if (
            any(type(s) is not Snapshot for s in captured)
            or len({s.source.id for s in captured}) != len(captured)
            or type(scores) is not dict
            or set(scores) != {s.source.id for s in captured}
        ):
            raise Unavailable("ML_DISCLOSURE_UNAVAILABLE")
        # No lexical rescue, anonymous fallback or guessed candidate mapping.
        return domain.select(
            "e5",
            scores.copy(),
            language=language,
            assert_disclosure=self.disclosure(captured, purpose),
        )
