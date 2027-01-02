"""Contract and processing checks; all examples are synthetic, not accuracy evidence."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta

import pytest

from app.event_consumers.contracts import (
    BoundAuthority,
    Snapshot,
    Unavailable,
    canonical,
    decode,
)
from app.event_consumers.processing import Processor
from app.event_consumers.runtime import (
    DOMAIN_ATTACHMENT_READY,
    Ingress,
    KafkaReceiver,
    TopicBinding,
    Worker,
    start,
)
from consumer_checks.support import (
    Admission,
    Authority,
    Encoder,
    Gate,
    Sources,
    envelope,
    event,
    record,
)


def test_exact_job_contract_matches_core_reference():
    v = envelope(kind="job")
    v.update(eventType="job.published", producer="marketplace")
    v["data"] = {
        "jobId": v["aggregateId"],
        "publisherAccountId": v["data"]["ownerAccountId"],
        "revision": 1,
    }
    e = decode(canonical(v).encode())
    assert e.purposes == ("embedding", "job_quality")
    assert e.source.kind == "job"


@pytest.mark.parametrize(
    "change",
    [
        lambda v: v.update(schemaVersion=True),
        lambda v: v.update(extra="private"),
        lambda v: v.update(eventType="review.private.recorded"),
        lambda v: v.update(producer="user"),
        lambda v: v.update(aggregateVersion=0),
        lambda v: v["data"].update(ownerAccountId="not-a-uuid"),
        lambda v: v["data"].update(sourceRevision=2),
        lambda v: v["data"].update(purposes=["sentiment"]),
        lambda v: v["data"].update(purposes=["embedding", "embedding"]),
        lambda v: v.update(occurredAt="2026-13-12T00:00:00.000Z"),
        lambda v: v["data"].update(text="Kafka must not contain private source text"),
    ],
)
def test_invalid_envelopes_rejected(change):
    v = envelope()
    change(v)
    with pytest.raises((ValueError, TypeError)):
        decode(canonical(v).encode())


@pytest.mark.parametrize(
    "raw",
    [b"{}", b"\xff", b'{"a":1,"a":2}', b'{"a":NaN}', b"x" * 32769],
    ids=["empty", "utf8", "duplicate", "nonfinite", "oversize"],
)
def test_poison_rejected(raw):
    with pytest.raises(ValueError):
        decode(raw)


def test_principal_substitution_and_expiry_denied():
    a = Admission()
    b = BoundAuthority(a, event())
    a.grant = replace(a.grant, id="33333333-3333-4333-8333-333333333333")
    with pytest.raises(Unavailable):
        b.check()
    a = Admission()
    a.grant = replace(a.grant, expires_at=datetime.now(UTC) - timedelta(seconds=1))
    with pytest.raises(Unavailable):
        BoundAuthority(a, event())


def test_local_checks_reject_truthy_policy():
    a = Admission()
    a.require = lambda *args: True
    with pytest.raises(Unavailable):
        BoundAuthority(a, event())


def test_no_runtime_activation():
    # Armed code capability alone still cannot supply a composition or authority.
    assert DOMAIN_ATTACHMENT_READY is True
    with pytest.raises(Unavailable):
        start()
    with pytest.raises(Unavailable):
        Worker(None).once(lease_ms=1000, retry_ms=10)
    with pytest.raises(Unavailable):
        KafkaReceiver.connect(
            bootstrap_servers=["unused"],
            group_id="x",
            ingress=Ingress(None, TopicBinding("x", "marketplace", ("job.published",))),
            ssl_context=None,
        )


def test_topic_and_owner_key_checked_before_store():
    class Store:
        def accept(self, *args):
            pytest.fail("Must not write")

    ingress = Ingress(
        Store(),
        TopicBinding("synthetic.ml.v1", "ml-service", ("ml.processing.requested",)),
        Gate(),
        Authority(),
    )
    r = record(canonical(envelope()).encode())
    r.key = b"forged"
    with pytest.raises(ValueError):
        ingress.receive(r)


def test_sentiment_unknown_language_and_private_policy():
    e = event(kind="review", purposes=["sentiment"])
    p = Processor()
    s = Sources(
        {"text": "Great work", "language": "si"}, "PRIVATE_ML_APPROVED"
    ).resolve(e, "sentiment")
    assert p.process(s, "sentiment").value["analysis"]["sentiment"] == "unknown"
    with pytest.raises(Unavailable):
        p.process(replace(s, visibility="VISIBLE"), "sentiment")


def test_missing_activity_stays_unknown():
    e = event(purposes=["risk"])
    s = Snapshot(e.source, 1, "policy", "VISIBLE", "{}")
    assert Processor().process(s, "risk").value["assessment"]["score"] is None


def test_fairpay_abstains_without_approved_data():
    e = event(kind="payment", purposes=["fair_pay"])
    s = Sources(
        {"category": "Cleaning", "currency": "LKR", "pay_unit": "ACTUAL_HOUR"}
    ).resolve(e, "fair_pay")
    result = Processor().process(s, "fair_pay").value
    assert result["status"] == "ABSTAIN" and result["production_ready"] is False
    assert "estimate" not in result


def test_embedding_is_versioned_advisory_and_requires_model():
    e = event()
    s = Sources().resolve(e, "embedding")
    with pytest.raises(Unavailable):
        Processor().process(s, "embedding")
    p = Processor(Encoder()).process(s, "embedding")
    assert p.value["dimensions"] == 384 and p.value["eligibility_granted"] is False


def test_hidden_payload_is_forbidden():
    e = event()
    with pytest.raises(ValueError):
        Sources(visibility="HIDDEN").resolve(e, "embedding")


def test_rewind_on_failure_no_offset_ack(monkeypatch):
    # The core suite has no optional broker SDK. Only this explicit failed-write
    # test supplies an SDK shell; real driver compatibility is tested on Kafka.
    import sys
    from types import SimpleNamespace

    monkeypatch.setitem(
        sys.modules,
        "kafka",
        SimpleNamespace(OffsetAndMetadata=None, TopicPartition=None),
    )

    class Client:
        def poll(self, **kwargs):
            return {"p": [record(canonical(envelope()).encode())]}

        def seek(self, p, offset):
            self.rewound = (p, offset)

        def commit(self, *args):
            pytest.fail("No ACK on failed transaction")

    class Store:
        def accept(self, *args):
            raise RuntimeError("Database failure")

    client = Client()
    ingress = Ingress(
        Store(),
        TopicBinding("synthetic.ml.v1", "ml-service", ("ml.processing.requested",)),
        Gate(),
        Authority(),
    )
    with pytest.raises(RuntimeError):
        KafkaReceiver(client, ingress).once()
    assert client.rewound == ("p", 0)


def test_transport_revision_does_not_round_in_peer_javascript():
    with pytest.raises(ValueError):
        decode(canonical(envelope(version=2147483648)).encode())


def test_default_denial_before_any_model_or_store_access():
    class Never:
        def __getattr__(self, name):
            pytest.fail("Unconfigured runtime reached a dependency")

    with pytest.raises(Unavailable):
        Ingress(
            Never(), TopicBinding("x", "ml-service", ("ml.processing.requested",))
        ).receive(None)


def test_truthy_gate_is_not_authorization():
    class BadGate:
        def assert_current(self):
            return True

    with pytest.raises(Unavailable):
        Worker(None, gate=BadGate()).once(lease_ms=1000, retry_ms=1)


def test_processed_result_is_immutable_snapshot():
    from app.event_consumers.processing import Processed

    value = {"nested": {"private": "original"}}
    result = Processed(value)
    value["nested"]["private"] = "changed"
    result.value["nested"]["private"] = "also changed"
    assert result.value["nested"]["private"] == "original"
