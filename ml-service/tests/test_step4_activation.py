"""Synthetic ports/readiness only; no live approval, broker, DB or model proof."""

import runpy
import ssl
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from types import SimpleNamespace

import pytest

from app.event_consumers import runtime
from app.event_consumers.activation import activation_policy_digest
from app.event_consumers.composition import ConsumerConfiguration
from app.event_consumers.contracts import Unavailable
from app.event_consumers.prewarmed import PersistentProcessor
from consumer_checks.support import Authority, Gate, Sources


def thresholds():
    # Arbitrary fixture overrides, not calibrated or approved production floors.
    return {"en": {"e5": 0.9}, "si": {"e5": 0.8}, "si-Latn": {"e5": 0.85}}


def configuration(environment="test"):
    return ConsumerConfiguration(
        profile="REVIEWED_NON_PRODUCTION",
        environment=environment,
        enabled=True,
        brokers=("synthetic.invalid:9093",),
        group="synthetic-step4-fixture",
    )


class PolicyApprovalFixture:
    def __init__(self, digest):
        self.digest, self.current, self.calls = digest, True, []

    def require_current(self, digest):
        self.calls.append(digest)
        if not self.current or digest != self.digest:
            raise Unavailable("AUDIT_SENTINEL_APPROVAL_OWNER_DETAILS")


@pytest.fixture
def fixture_ports(monkeypatch):
    calls = []
    processor = PersistentProcessor(mode="e5")
    # Explicit synthetic model-readiness double: no weights are loaded here.
    # Real cache/revision/hash/deadline behavior remains tested in test_prewarmed.
    monkeypatch.setattr(processor, "assert_ready", lambda **_: None)
    approval = PolicyApprovalFixture(activation_policy_digest(thresholds()))

    def factory(gate):
        calls.append("store")
        gate.assert_current()
        return SimpleNamespace(
            assert_registration=lambda: calls.append("registration"),
            claim=lambda _: calls.append("claim"),
        )

    def connect(**kwargs):
        calls.append("connect")
        kwargs["ingress"].gate.assert_current()

        def poll(**_):
            calls.append("poll")
            return False

        return SimpleNamespace(
            client=SimpleNamespace(close=lambda **_: calls.append("close")), once=poll
        )

    ports = {
        "store_factory": factory,
        "binding": runtime.TopicBinding(
            "synthetic.ml.v1", "ml-service", ("ml.processing.requested",)
        ),
        "readiness": Gate(),
        "policy_approval": approval,
        "authority": Authority(),
        "sources": Sources(),
        "processor": processor,
        "ssl_context": ssl.create_default_context(),
        "connect": connect,
    }
    yield calls, ports
    processor.close()


def open_fixture(ports, values=None):
    return runtime.start(
        configuration(),
        language_thresholds=thresholds() if values is None else values,
        **ports,
    )


def test_true_capability_does_not_install_normal_startup_or_thresholds():
    assert runtime.DOMAIN_ATTACHMENT_READY is True
    with pytest.raises(Unavailable):
        runtime.start()


def test_missing_overrides_never_load_exploratory_profile(fixture_ports):
    calls, ports = fixture_ports
    with pytest.raises(Unavailable, match="ML_ABSTENTION_CONFIGURATION"):
        runtime.start(configuration(), **ports)
    assert calls == []


@pytest.mark.parametrize(
    "missing",
    [
        "readiness",
        "policy_approval",
        "authority",
        "sources",
        "processor",
        "ssl_context",
    ],
)
def test_missing_binding_denies_before_any_store_or_broker(fixture_ports, missing):
    calls, ports = fixture_ports
    ports[missing] = None
    with pytest.raises(Unavailable):
        open_fixture(ports)
    assert calls == []


@pytest.mark.parametrize("environment", ["production", "staging"])
def test_existing_environment_prohibitions_are_preserved(fixture_ports, environment):
    calls, ports = fixture_ports
    with pytest.raises(Unavailable):
        runtime.start(
            configuration(environment), language_thresholds=thresholds(), **ports
        )
    assert calls == []


def test_process_production_environment_cannot_be_bypassed(fixture_ports, monkeypatch):
    calls, ports = fixture_ports
    monkeypatch.setenv("ML_ENVIRONMENT", "production")
    with pytest.raises(Unavailable):
        open_fixture(ports)
    assert calls == []


def test_policy_approval_is_bound_to_normalized_model_and_threshold_fingerprint(
    fixture_ports,
):
    calls, ports = fixture_ports
    changed = thresholds()
    changed["si"]["e5"] = 0.95
    with pytest.raises(Unavailable, match="^ML_ACTIVATION_UNAVAILABLE$") as caught:
        open_fixture(ports, changed)
    assert "AUDIT_SENTINEL" not in str(caught.value)
    assert calls == []


def test_default_mode_or_unwarmed_e5_cannot_supply_model_readiness(fixture_ports):
    calls, ports = fixture_ports
    for mode in ["default", "e5"]:
        p = PersistentProcessor(mode=mode)
        try:
            with pytest.raises(Unavailable):
                open_fixture(dict(ports, processor=p))
        finally:
            p.close()
    assert calls == []


def test_false_gate_denies_before_composition_and_rolls_back_existing_handle(
    fixture_ports, monkeypatch
):
    calls, ports = fixture_ports
    host = open_fixture(ports)
    calls.clear()
    monkeypatch.setattr(runtime, "DOMAIN_ATTACHMENT_READY", False)
    with pytest.raises(Unavailable):
        open_fixture(ports)
    with pytest.raises(Unavailable, match="ML_DOMAIN_ATTACHMENT_DISABLED"):
        host.once()
    assert calls == []
    host.close()
    assert calls == ["close"]


def test_selection_requires_disclosure_and_fresh_policy_approval(fixture_ports):
    _, ports = fixture_ports
    values = thresholds()
    host = open_fixture(ports, values)
    try:
        with pytest.raises(Unavailable, match="ML_DISCLOSURE_UNAVAILABLE"):
            host.select("e5", {"a": 0.81}, language="si")
        checked = []
        result = host.select(
            "e5",
            {"a": 0.81},
            language="si",
            assert_disclosure=lambda: checked.append(True),
        )
        assert checked == [True, True] and result["ranked_ids"] == ["a"]
        assert result["bm25_rescue_applied"] is False
        values["si"]["e5"] = 0.99
        assert host.select(
            "e5", {"a": 0.81}, language="si", assert_disclosure=lambda: None
        )["ranked_ids"] == ["a"]
        ports["policy_approval"].current = False
        with pytest.raises(Unavailable, match="ML_ACTIVATION_UNAVAILABLE"):
            host.select(
                "e5", {"a": 0.99}, language="si", assert_disclosure=lambda: None
            )
    finally:
        host.close()


@pytest.mark.parametrize("language", [None, "singlish", "en-US", "unknown"])
def test_missing_or_unknown_language_still_fails_closed(fixture_ports, language):
    _, ports = fixture_ports
    host = open_fixture(ports)
    try:
        with pytest.raises(Unavailable, match="ML_ABSTENTION_CONFIGURATION"):
            host.select(
                "e5", {"a": 0.99}, language=language, assert_disclosure=lambda: None
            )
    finally:
        host.close()


@pytest.mark.parametrize("result", [True, False])
def test_disclosure_boolean_is_not_authority(fixture_ports, result):
    _, ports = fixture_ports
    host = open_fixture(ports)
    try:
        with pytest.raises(Unavailable, match="ML_DISCLOSURE_UNAVAILABLE"):
            host.select(
                "e5", {"a": 0.99}, language="en", assert_disclosure=lambda: result
            )
    finally:
        host.close()


@pytest.mark.parametrize("revoke", ["domain", "readiness", "approval", "environment"])
def test_revocation_while_selection_is_withheld_prevents_disclosure(
    fixture_ports, monkeypatch, revoke
):
    _, ports = fixture_ports
    host = open_fixture(ports)
    arrived, release = Event(), Event()
    original = host._policy.select

    def withheld(*args, **kwargs):
        arrived.set()
        assert release.wait(3)
        return original(*args, **kwargs)

    monkeypatch.setattr(host._policy, "select", withheld)
    try:
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(
                host.select,
                "e5",
                {"a": 0.99},
                language="si",
                assert_disclosure=lambda: None,
            )
            assert arrived.wait(3)
            if revoke == "domain":
                monkeypatch.setattr(runtime, "DOMAIN_ATTACHMENT_READY", False)
            elif revoke == "readiness":
                ports["readiness"].enabled = False
            elif revoke == "environment":
                monkeypatch.setenv("ML_ENVIRONMENT", "production")
            else:
                ports["policy_approval"].current = False
            release.set()
            with pytest.raises(Unavailable):
                pending.result(timeout=3)
    finally:
        release.set()
        host.close()


def test_revocation_during_connect_closes_exact_returned_client(fixture_ports):
    calls, ports = fixture_ports
    connect = ports["connect"]

    def revoke(**kwargs):
        receiver = connect(**kwargs)
        ports["policy_approval"].current = False
        return receiver

    ports["connect"] = revoke
    with pytest.raises(Unavailable):
        open_fixture(ports)
    assert calls == ["store", "registration", "connect", "close"]


def test_bm25_activation_escape_hatch_is_not_supported(fixture_ports):
    calls, ports = fixture_ports
    with pytest.raises(Unavailable):
        open_fixture(dict(ports, bm25_rescue_enabled=True))
    assert calls == []


def test_failed_store_construction_withdraws_its_captured_gate(fixture_ports):
    calls, ports = fixture_ports
    captured = []

    def fail(gate):
        captured.append(gate)
        raise Unavailable("fixture construction failure")

    ports["store_factory"] = fail
    with pytest.raises(Unavailable):
        open_fixture(ports)
    assert calls == [] and len(captured) == 1
    with pytest.raises(Unavailable, match="ML_DOMAIN_ATTACHMENT_DISABLED"):
        captured[0].assert_current()


def test_run_revoked_before_entry_still_closes_owned_consumer(fixture_ports):
    calls, ports = fixture_ports
    host = open_fixture(ports)
    calls.clear()
    ports["policy_approval"].current = False
    with pytest.raises(Unavailable):
        host.run(Event())
    assert calls == ["close"]


def test_existing_production_guard_is_fresh_for_selection_too(fixture_ports, monkeypatch):
    _, ports = fixture_ports
    host = open_fixture(ports)
    try:
        monkeypatch.setenv("NODE_ENV", "production")
        with pytest.raises(Unavailable):
            host.select("e5", {"a": 0.99}, language="en", assert_disclosure=lambda: None)
    finally:
        host.close()


def test_packaging_probe_checks_behavior_in_both_gate_states(monkeypatch):
    probe = runpy.run_path(
        str(Path(__file__).resolve().parents[1] / "scripts/check-container-runtime.py")
    )["check_default_attachment_denial"]
    for flag in [True, False]:
        monkeypatch.setattr(runtime, "DOMAIN_ATTACHMENT_READY", flag)
        report = probe()
        assert report["domain_attachment_ready"] is flag
        assert report["normal_start_denied"] is report["rollback_start_denied"] is True
        assert report["activation_approved"] is False
        assert runtime.DOMAIN_ATTACHMENT_READY is flag
    monkeypatch.setattr(runtime, "start", lambda: None)
    with pytest.raises(AssertionError):
        probe()
