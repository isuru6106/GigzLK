"""Synthetic host/source/transport ports; not live source or Kafka acceptance."""

import ssl
from dataclasses import replace
from threading import Event
from types import SimpleNamespace

import pytest

from app.event_consumers.composition import (
    AttachmentGate,
    ConsumerConfiguration,
    ReviewedSources,
    attach_consumer,
)
from app.event_consumers.contracts import Unavailable
from app.event_consumers.prewarmed import PersistentProcessor
from app.event_consumers.runtime import TopicBinding
from consumer_checks.support import Authority, Gate, Sources, event

_owned_processors = []


@pytest.fixture(autouse=True)
def close_owned_fixture_processors():
    yield
    while _owned_processors:
        _owned_processors.pop().close()


def configuration(**changes):
    return ConsumerConfiguration(
        profile="REVIEWED_NON_PRODUCTION",
        environment="test",
        enabled=True,
        brokers=("synthetic.invalid:9093",),
        group="synthetic-test-group",
        **changes,
    )


def ports():
    calls = []
    processor = PersistentProcessor()
    _owned_processors.append(processor)
    processor.warm()  # Default-mode synthetic fixture: no E5/model assets.
    store = SimpleNamespace(
        assert_registration=lambda: calls.append("registration"),
        claim=lambda _: None,
    )

    def close(**kwargs):
        assert kwargs == {"autocommit": False, "timeout_ms": 3000}
        calls.append("close")

    client = SimpleNamespace(close=close)

    def connect(**kwargs):
        calls.append("connect")
        kwargs["ingress"].gate.assert_current()
        return SimpleNamespace(client=client, once=lambda **_: False)

    return calls, {
        "store_factory": lambda gate: store,
        "binding": TopicBinding(
            "synthetic.ml.v1", "ml-service", ("ml.processing.requested",)
        ),
        "readiness": Gate(),
        "authority": Authority(),
        "sources": Sources(),
        "processor": processor,
        "ssl_context": ssl.create_default_context(),
        "connect": connect,
    }


@pytest.mark.parametrize(
    "change",
    [
        {"profile": "DISABLED"},
        {"environment": "production"},
        {"enabled": False},
        {"enabled": 1},
        {"brokers": ()},
        {"group": ""},
        {"poll_ms": 1001},
        {"lease_ms": True},
    ],
)
def test_invalid_configuration_never_connects(change):
    calls, args = ports()
    with pytest.raises((Unavailable, ValueError)):
        attach_consumer(replace(configuration(), **change), **args)
    assert calls == []


@pytest.mark.parametrize(
    "missing", ["readiness", "authority", "sources", "processor", "ssl_context"]
)
def test_profile_cannot_supply_missing_dependencies(missing):
    calls, args = ports()
    args[missing] = None
    with pytest.raises(Unavailable):
        attach_consumer(configuration(), **args)
    assert calls == []


def test_database_disabled_denies_before_broker_connection():
    calls, args = ports()

    def disabled():
        raise Unavailable("Synthetic database registration disabled")

    args["store_factory"] = lambda gate: SimpleNamespace(assert_registration=disabled)
    with pytest.raises(Unavailable):
        attach_consumer(configuration(), **args)
    assert calls == []


def test_production_environment_cannot_activate(monkeypatch):
    calls, args = ports()
    monkeypatch.setenv("ML_ENVIRONMENT", "production")
    with pytest.raises(Unavailable):
        attach_consumer(configuration(), **args)
    assert calls == []


def test_explicit_attachment_runs_bounded_and_closes_without_starting_worker_thread():
    calls, args = ports()
    attachment = attach_consumer(configuration(), **args)
    assert calls == ["registration", "connect"]
    assert attachment.once() is False
    stop = Event()
    stop.set()
    attachment.run(stop)
    attachment.close()
    assert calls == ["registration", "connect", "close"]
    with pytest.raises(Unavailable):
        attachment.once()


def test_revocation_during_connect_closes_client_without_returning_attachment():
    calls, args = ports()
    original = args["connect"]

    def connect(**kwargs):
        receiver = original(**kwargs)
        args["readiness"].enabled = False
        return receiver

    args["connect"] = connect
    with pytest.raises(Unavailable):
        attach_consumer(configuration(), **args)
    assert calls == ["registration", "connect", "close"]


@pytest.mark.parametrize(
    "visibility", ["VISIBLE", "PRIVATE_ML_APPROVED", "HIDDEN", "DELETED"]
)
def test_review_visibility_and_purpose(visibility):
    source = Sources(
        payload={} if visibility in {"HIDDEN", "DELETED"} else {"text": "Synthetic"},
        visibility=visibility,
    )
    adapter = ReviewedSources(source, AttachmentGate(configuration(), Gate()))
    e = event(kind="review", purposes=["sentiment"])
    if visibility == "VISIBLE":
        with pytest.raises(Unavailable):
            adapter.resolve(e, "sentiment")
    else:
        assert adapter.resolve(e, "sentiment").visibility == visibility
    with pytest.raises(Unavailable):
        adapter.resolve(e, "embedding")


def test_stale_owner_and_late_withdrawal_binding_denied():
    e = event(version=2)
    adapter = ReviewedSources(
        Sources(version=1), AttachmentGate(configuration(), Gate())
    )
    with pytest.raises(Unavailable):
        adapter.resolve(e, "embedding")
    source = Sources()
    resolve = source.resolve
    source.resolve = lambda e, p: replace(
        resolve(e, p),
        source=replace(e.source, owner="33333333-3333-4333-8333-333333333333"),
    )
    with pytest.raises(Unavailable):
        ReviewedSources(source, AttachmentGate(configuration(), Gate())).resolve(
            event(), "embedding"
        )


def test_authenticated_membership_is_not_an_authoritative_ml_source():
    # No Auth assertion-verification/source endpoint or ML membership use case
    # is approved by #323. Even a caller's eligible membership projection is not
    # the existing source/consent/revision Snapshot contract.
    source = SimpleNamespace(
        resolve=lambda *_: SimpleNamespace(
            authenticated=True, eligible=True, participantAccountIds=[]
        )
    )
    adapter = ReviewedSources(source, AttachmentGate(configuration(), Gate()))
    with pytest.raises(Unavailable):
        adapter.resolve(event(kind="review", purposes=["sentiment"]), "sentiment")
