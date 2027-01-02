#!/usr/bin/env python3
"""Synthetic owner authority only; no registrations, stores or live hosts enabled."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from app.abstention import LanguageSimilarityPolicy
from app.event_consumers.activation import activation_policy_digest
from app.event_consumers.backend_bindings import BackendBindings, OwnerBinding
from app.event_consumers.contracts import (
    BoundAuthority,
    Event,
    Grant,
    Snapshot,
    SourceKey,
    Unavailable,
)


def fixture():
    epoch = str(uuid4())
    binding = OwnerBinding(
        "fixture-registration",
        1,
        "fixture-issuer",
        "fixture-service",
        "ml-event-processing",
        "fixture-kid",
        "fixture-action",
        "embedding",
        epoch,
        datetime.now(UTC) + timedelta(seconds=30),
        "fixture-native-session",
        "fixture-account",
        "fixture-invocation",
    )
    event = Event(
        "marketplace",
        str(uuid4()),
        "job.published",
        SourceKey("marketplace", "job", str(uuid4()), str(uuid4())),
        1,
        ("embedding",),
        "a" * 64,
    )
    snapshot = Snapshot(
        event.source, 1, "fixture-policy", "VISIBLE", '{"text":"fixture"}'
    )
    thresholds = {lang: {"e5": 0.5} for lang in ("en", "si", "si-Latn")}

    class Ports:
        revoked = False
        withdrawn = False
        registered = True
        ready = True
        approved = activation_policy_digest(thresholds)

        def registration(self, _binding):
            if not self.registered:
                raise RuntimeError("PRIVATE_KEY_OR_REGISTRATION")

        def session(self, _binding):
            if self.revoked:
                raise RuntimeError("PRIVATE_SESSION")

        def resource(self, _binding, _phase, _snapshot, _purpose):
            if self.withdrawn:
                raise RuntimeError("PRIVATE_RESOURCE")

        def source(self, _binding, _snapshot, _purpose):
            if self.withdrawn:
                raise RuntimeError("PRIVATE_SOURCE")

        def readiness(self, _binding):
            if not self.ready:
                raise RuntimeError("PRIVATE_RESTORE")

        def policy(self, _binding, digest):
            if digest != self.approved:
                raise RuntimeError("PRIVATE_APPROVAL")

        def grant(self, b, _event):
            return Grant(
                b.subject,
                b.issuer,
                str(uuid4()),
                1,
                b.audience,
                b.restore_epoch,
                b.expires_at,
            )

        def snapshot(self, _binding, _event, _purpose):
            return snapshot

    ports = Ports()
    return BackendBindings(binding, ports), ports, event, snapshot, thresholds


def test_default_provider_is_denied_and_registration_never_substitutes_resource():
    owner, ports, _, snapshot, _ = fixture()
    with pytest.raises(Unavailable):
        BackendBindings(owner.binding).assert_current()
    ports.withdrawn = True
    with pytest.raises(Unavailable, match="^ML_OWNER_UNAVAILABLE$"):
        owner.disclosure((snapshot,), "embedding")()


@pytest.mark.parametrize("language", ("en", "si", "si-Latn"))
def test_authorized_no_match_is_not_denial(language):
    owner, ports, _, snapshot, thresholds = fixture()
    check = owner.disclosure((snapshot,), "embedding")
    owner.policy_fingerprint(thresholds)
    check()
    result = LanguageSimilarityPolicy(thresholds).select("e5", {}, language=language)
    check()
    assert result["status"] == "NO_MATCH"
    assert result["bm25_rescue_applied"] is False
    ports.revoked = True
    with pytest.raises(Unavailable):
        check()  # never return a fabricated NO_MATCH after denial


def test_bound_selection_withholds_result_after_late_source_withdrawal():
    owner, ports, _, snapshot, thresholds = fixture()

    class Domain:
        def select(self, method, scores, *, language, assert_disclosure):
            assert_disclosure()
            result = LanguageSimilarityPolicy(thresholds).select(
                method, scores, language=language
            )
            ports.withdrawn = True  # deterministic post-inference withdrawal
            assert_disclosure()
            return result

    with pytest.raises(Unavailable):
        owner.select(
            Domain(),
            {snapshot.source.id: 0.1},
            language="si",
            snapshots=(snapshot,),
            purpose="embedding",
        )
    with pytest.raises(Unavailable):
        owner.select(
            Domain(),
            {"foreign": 0.1},
            language="en",
            snapshots=(snapshot,),
            purpose="embedding",
        )


@pytest.mark.parametrize("attribute", ("revoked", "withdrawn"))
def test_wait_inference_persistence_and_final_disclosure_recheck(attribute):
    owner, ports, event, snapshot, _ = fixture()
    bound = BoundAuthority(owner.admit(event), event)
    bound.check(snapshot, "embedding")
    # Deterministic simulated inference/lock wait; independent owner state changes.
    setattr(ports, attribute, True)
    with pytest.raises(Unavailable):
        bound.check(snapshot, "embedding")
    with pytest.raises(Unavailable):
        owner.disclosure((snapshot,), "embedding")()


def test_registration_policy_and_restore_are_independently_required():
    owner, ports, _, _, thresholds = fixture()
    ports.registered = False
    with pytest.raises(Unavailable):
        owner.assert_current()
    ports.registered = True
    ports.approved = "0" * 64
    with pytest.raises(Unavailable):
        owner.policy_fingerprint(thresholds)
    ports.approved = activation_policy_digest(thresholds)
    ports.ready = False
    with pytest.raises(Unavailable):
        owner.require_current(ports.approved)
    with pytest.raises(Unavailable):
        owner.policy_fingerprint({"en": {"e5": 0.5}})


def test_truthy_or_async_local_authority_is_not_approval():
    owner, ports, _, _, _ = fixture()
    ports.registration = lambda _b: True
    with pytest.raises(Unavailable):
        BackendBindings(owner.binding, ports).assert_current()

    async def async_registration(_b):
        return None

    # New adapter captures methods at construction; use an explicitly new instance.
    ports.registration = async_registration
    with pytest.raises(Unavailable):
        BackendBindings(owner.binding, ports).assert_current()
