"""Synthetic failure matrix; no live model, broker, DB or authority acceptance.

SQL-spy cases execute real PostgresStore branches but do not prove PostgreSQL
transaction durability. Native guarantees belong to consumer_checks/test_postgres.py.
"""

import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from threading import Event
from types import SimpleNamespace

import pytest

from app.event_consumers.contracts import BoundAuthority, Unavailable, canonical
from app.event_consumers.postgres import PostgresStore
from app.event_consumers.processing import E5Encoder, Processor
from app.event_consumers.runtime import Ingress, KafkaReceiver, TopicBinding, Worker
from consumer_checks.support import Admission, Authority, Gate, Sources, envelope, event, record


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    import socket

    def forbidden(*args, **kwargs):
        pytest.fail("Failure matrix must not access a network")

    monkeypatch.setattr(socket.socket, "connect", forbidden)
    monkeypatch.setattr(socket, "create_connection", forbidden)
    # SQL-spy tests need only the driver's IDLE sentinel, not an installed driver.
    # This test-local SDK shell is undone after each test; native PG checks use
    # the real psycopg package in the separate vector/consumer environment.
    monkeypatch.setitem(sys.modules, "psycopg.pq", SimpleNamespace(
        TransactionStatus=SimpleNamespace(IDLE=0)))


class WorkerStoreFixture:
    """Observation-only worker port; no simulated durable/transaction guarantees."""

    def __init__(self, e):
        self.ticket = {
            "purpose": e.purposes[0],
            "event": dict(
                producer=e.producer, event_id=e.id, event_type=e.type,
                domain=e.source.domain, kind=e.source.kind, source_id=e.source.id,
                owner_id=e.source.owner, revision=e.revision,
                purposes=list(e.purposes), fingerprint=e.fingerprint,
            ),
        }
        self.finish_calls = []
        self.retries = []

    def claim(self, lease_ms):
        return self.ticket

    def finish(self, *args):
        self.finish_calls.append(args)

    def retry(self, ticket, retry_ms):
        self.retries.append((ticket, retry_ms))


def run_worker(store, **kwargs):
    return Worker(store, gate=kwargs.pop("gate", Gate()),
                  authority=kwargs.pop("authority", Authority()), **kwargs).once(
                      lease_ms=1000, retry_ms=100)


@pytest.mark.parametrize("failure", ["missing", "corrupt"])
def test_cache_only_loader_failure_never_encodes_or_falls_back(monkeypatch, tmp_path, failure):
    # Loader failures are injected, not a claim of native weight-file validation.
    asset = tmp_path / "fixture.safetensors"
    if failure == "corrupt":
        asset.write_bytes(b"invalid synthetic weight header")
    calls = []

    def loader(name, **kwargs):
        calls.append((name, kwargs))
        assert kwargs["local_files_only"] is True
        assert kwargs["trust_remote_code"] is False
        assert kwargs["token"] is False
        assert kwargs["model_kwargs"] == {"use_safetensors": True}
        assert kwargs["revision"] == "614241f622f53c4eeff9890bdc4f31cfecc418b3"
        if not asset.exists():
            raise FileNotFoundError("Synthetic missing asset")
        raise OSError("Synthetic corrupt asset")

    monkeypatch.setitem(sys.modules, "sentence_transformers", SimpleNamespace(SentenceTransformer=loader))
    e = event()
    store = WorkerStoreFixture(e)
    encoder = E5Encoder()
    with pytest.raises(OSError):
        run_worker(store, sources=Sources(), processor=Processor(encoder))
    assert len(calls) == 1
    assert calls[0][0] == "intfloat/multilingual-e5-small"
    assert encoder.model is None and store.finish_calls == []
    assert len(store.retries) == 1


@pytest.mark.parametrize("language,reason", [(None, "missing_language"), ("si", "unsupported_language"), ("ta", "unsupported_language"), ("fr", "unsupported_language")])
def test_sentiment_abstains_for_missing_or_unsupported_language(language, reason):
    e = event(kind="review", purposes=["sentiment"])
    snapshot = Sources({"text": "Great prompt helpful service", "language": language}, "PRIVATE_ML_APPROVED").resolve(e, "sentiment")
    result = Processor().process(snapshot, "sentiment").value
    assert result["analysis"]["sentiment"] == "unknown"
    assert result["analysis"]["reason"] == reason
    assert "score" not in result["analysis"]
    assert result["advisory_only"] is True


@pytest.mark.parametrize("failure", [Unavailable, TimeoutError, ConnectionError])
def test_unavailable_source_never_calls_processor_or_settlement(failure):
    store = WorkerStoreFixture(event())

    def resolve(*args):
        raise failure("Synthetic source failure")

    def process(*args):
        pytest.fail("Unavailable source reached processing")

    with pytest.raises(failure):
        run_worker(store, sources=SimpleNamespace(resolve=resolve), processor=SimpleNamespace(process=process))
    assert store.finish_calls == [] and len(store.retries) == 1


def test_provider_inference_timeout_is_retried_without_a_result():
    store = WorkerStoreFixture(event())

    def encode(text):
        raise TimeoutError("Synthetic provider deadline")

    with pytest.raises(TimeoutError):
        run_worker(store, sources=Sources(), processor=Processor(SimpleNamespace(encode=encode)))
    assert store.finish_calls == [] and len(store.retries) == 1


@pytest.mark.parametrize("revocation", ["gate", "grant"])
def test_stalled_inference_withholds_result_and_late_revocation_denies(revocation):
    arrived, resume = Event(), Event()
    gate, admission = Gate(), Admission()
    store = WorkerStoreFixture(event())

    def encode(text):
        arrived.set()
        assert resume.wait(3), "Fixture must release stalled encoder"
        return "[" + ",".join(["1"] + ["0"] * 383) + "]"

    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(run_worker, store, gate=gate, authority=Authority(admission),
                             sources=Sources(), processor=Processor(SimpleNamespace(encode=encode)))
        try:
            assert arrived.wait(3)
            assert not future.done() and store.finish_calls == []
            if revocation == "gate":
                gate.enabled = False  # Synthetic cancellation/readiness withdrawal.
            else:
                admission.enabled = False
        finally:
            resume.set()
        with pytest.raises(Unavailable):
            future.result(timeout=3)
    assert store.finish_calls == [] and len(store.retries) == 1


class SQLSpyFixture:
    """Deterministic query responses for actual store branches, not a DB emulator."""

    def __init__(self, answers):
        from psycopg.pq import TransactionStatus
        self.info = SimpleNamespace(transaction_status=TransactionStatus.IDLE)
        self.answers = list(answers)
        self.queries = []

    def transaction(self):
        return nullcontext()

    def execute(self, statement, params=None):
        self.queries.append((statement, params))
        if statement.startswith("SELECT set_config"):
            return SimpleNamespace(fetchone=lambda: None)
        assert self.answers, "Unexpected query"
        expected, row = self.answers.pop(0)
        assert expected in statement
        return SimpleNamespace(fetchone=lambda: row, rowcount=1)


def real_store(db):
    return PostgresStore(db, Gate(), statement_timeout_ms=1000, lock_timeout_ms=500)


def test_exhausted_retained_capacity_denies_before_any_insert():
    e = event()
    db = SQLSpyFixture([
        ("SELECT enabled,retained_limit", {"enabled": True, "retained_limit": 1}),
        ("SELECT fingerprint,topic", None), ("SELECT count(*)", {"n": 1}),
    ])
    with pytest.raises(Unavailable):
        real_store(db).accept(e, "synthetic.ml.v1", 0, 1, BoundAuthority(Admission(), e))
    assert not db.answers
    assert all(not q.lstrip().startswith(("INSERT", "UPDATE", "DELETE")) for q, _ in db.queries)


@pytest.mark.parametrize("terminal", ["DONE", "STALE"])
def test_lost_settlement_ack_retry_is_conditional_not_resurrection(terminal):
    # Inspect the real recovery SQL; actual SQL behavior is covered by PG tests.
    db = SQLSpyFixture([("SELECT enabled", {"enabled": True}), ("UPDATE ml_consumer.work", None)])
    real_store(db).retry({"id": "fixture-work", "claim_id": "original-claim"}, 100)
    query, params = db.queries[-1]
    assert "AND state='CLAIMED' AND claim_id=%s" in query
    assert terminal not in query  # No explicit terminal-state replacement branch.
    assert params == (100, "fixture-work", "original-claim")
    assert len(db.queries) == 3


@pytest.mark.parametrize("revision,deleted", [(5, True), (5, False)])
def test_stale_or_deleted_source_never_upserts_old_result(revision, deleted):
    e = event(kind="review", purposes=["sentiment"])
    ticket = {"id": "fixture-work", "claim_id": "fixture-claim", "purpose": "sentiment"}
    original = WorkerStoreFixture(e).ticket["event"]
    answers = [
        ("SELECT enabled", {"enabled": True}),
        ("SELECT owner_id,revision,deleted", {"owner_id": e.source.owner, "revision": revision, "deleted": deleted}),
        ("SELECT state,claim_id", {"state": "CLAIMED", "claim_id": ticket["claim_id"], "fresh": True,
                                  "producer": e.producer, "event_id": e.id, "purpose": "sentiment"}),
        ("SELECT * FROM ml_consumer.inbox", original),
    ]
    if deleted:
        answers.append(("DELETE FROM ml_consumer.results", None))
    answers.append(("UPDATE ml_consumer.work", None))
    db = SQLSpyFixture(answers)
    snapshot = Sources({"text": "Great service", "language": "en"}, "PRIVATE_ML_APPROVED").resolve(e, "sentiment")
    result = real_store(db).finish(ticket, e, snapshot, Processor().process(snapshot, "sentiment"), BoundAuthority(Admission(), e))
    assert result == "STALE" and not db.answers
    assert not any("INSERT INTO ml_consumer.results" in q for q, _ in db.queries)
    if deleted:
        assert any("DELETE FROM ml_consumer.results" in q for q, _ in db.queries)


def test_lost_ingress_ack_rewinds_then_duplicate_ack_without_second_submission(monkeypatch):
    monkeypatch.setitem(sys.modules, "kafka", SimpleNamespace(
        OffsetAndMetadata=lambda *args: args, TopicPartition=lambda *args: args))
    raw = canonical(envelope()).encode()
    received = record(raw)
    accepted, commits, rewinds = set(), [], []
    # Durability/idempotency here is explicitly a fixture; real store duplicate
    # detection is independently exercised below and native PG checks cover commit.
    class StoreFixture:
        def accept(self, e, *args):
            if e.id in accepted:
                return "DUPLICATE"
            accepted.add(e.id)
            return "ACCEPTED"

    def commit(value):
        commits.append(value)
        if len(commits) == 1:
            raise TimeoutError("Synthetic lost broker ACK")

    client = SimpleNamespace(poll=lambda **_: {"p": [received]}, commit=commit,
                             seek=lambda p, offset: rewinds.append((p, offset)))
    ingress = Ingress(StoreFixture(), TopicBinding("synthetic.ml.v1", "ml-service", ("ml.processing.requested",)), Gate(), Authority())
    receiver = KafkaReceiver(client, ingress)
    with pytest.raises(TimeoutError):
        receiver.once()
    assert rewinds == [("p", 0)]
    assert receiver.once() is True and len(accepted) == 1 and len(commits) == 2


def test_actual_store_duplicate_identity_does_not_create_work():
    e = event()
    db = SQLSpyFixture([
        ("SELECT enabled,retained_limit", {"enabled": True, "retained_limit": 10}),
        ("SELECT fingerprint,topic", {"fingerprint": e.fingerprint, "topic": "synthetic.ml.v1"}),
    ])
    assert real_store(db).accept(e, "synthetic.ml.v1", 0, 2, BoundAuthority(Admission(), e)) == "DUPLICATE"
    assert not db.answers and not any(q.startswith("INSERT") for q, _ in db.queries)


def test_risk_and_fair_pay_missing_evidence_do_not_fabricate_estimates():
    risk_event = event(purposes=["risk"])
    risk = Processor().process(Sources({}).resolve(risk_event, "risk"), "risk").value
    assert risk["assessment"]["score"] is None
    pay_event = event(kind="payment", purposes=["fair_pay"])
    pay = Processor().process(Sources({"category": "Cleaning", "currency": "LKR", "pay_unit": "ACTUAL_HOUR"}).resolve(pay_event, "fair_pay"), "fair_pay").value
    assert pay["status"] == "ABSTAIN" and pay["production_ready"] is False
    assert "estimate" not in pay
