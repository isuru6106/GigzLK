"""Real PostgreSQL/pgvector and Kafka tests against fresh nonce-owned fixtures only."""

import json
import os
import secrets
import threading
from pathlib import Path
from uuid import uuid4

import psycopg
import pytest
from psycopg import sql
from psycopg.rows import dict_row

from app.event_consumers.contracts import (
    BoundAuthority,
    Conflict,
    Unavailable,
    canonical,
    decode,
)
from app.event_consumers.postgres import PostgresStore
from app.event_consumers.processing import E5Encoder, Processor
from app.event_consumers.runtime import Ingress, KafkaReceiver, TopicBinding, Worker
from consumer_checks.support import (
    Admission,
    Authority,
    Encoder,
    Gate,
    Sources,
    envelope,
    event,
)


@pytest.fixture(scope="session")
def config():
    path = os.environ.get("MEMBER4_OWNED_FIXTURE")
    if not path:
        pytest.skip("Explicit fresh fixture manifest required")
    c = json.loads(Path(path).read_text())
    import subprocess

    for name in (c["pg"], c["kafka"]):
        label = subprocess.check_output(
            [
                "docker",
                "inspect",
                "--format",
                '{{index .Config.Labels "member4.fixture"}}',
                name,
            ],
            text=True,
        ).strip()
        assert label == c["nonce"]
    return c


@pytest.fixture
def db(config):
    kwargs = dict(
        host="127.0.0.1",
        port=config["pgport"],
        user="postgres",
        password=config["password"],
        autocommit=True,
        row_factory=dict_row,
    )
    name = "ml_" + uuid4().hex
    role = "r_" + uuid4().hex
    password = secrets.token_hex(20)
    with psycopg.connect(dbname="postgres", **kwargs) as admin:
        admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        admin.execute(
            sql.SQL("CREATE ROLE {} LOGIN PASSWORD {}").format(
                sql.Identifier(role), sql.Literal(password)
            )
        )
    with psycopg.connect(dbname=name, **kwargs) as owner:
        owner.execute("CREATE EXTENSION vector")
        owner.execute(
            (
                Path(__file__).parents[1] / "migrations/001_event_consumers.sql"
            ).read_text()
        )
        owner.execute("UPDATE ml_consumer.control SET enabled=true,retained_limit=100")
        owner.execute(
            sql.SQL("GRANT USAGE ON SCHEMA ml_consumer TO {}").format(
                sql.Identifier(role)
            )
        )
        owner.execute(
            sql.SQL("GRANT UPDATE(lock_token) ON ml_consumer.control TO {}").format(
                sql.Identifier(role)
            )
        )
        for table, grants in [
            ("control", "SELECT"),
            ("sources", "SELECT,INSERT,UPDATE"),
            ("inbox", "SELECT,INSERT"),
            ("work", "SELECT,INSERT,UPDATE"),
            ("results", "SELECT,INSERT,UPDATE,DELETE"),
        ]:
            owner.execute(
                sql.SQL("GRANT " + grants + " ON ml_consumer.{} TO {}").format(
                    sql.Identifier(table), sql.Identifier(role)
                )
            )
        with psycopg.connect(
            dbname=name, **{**kwargs, "user": role, "password": password}
        ) as conn:
            yield (
                conn,
                owner,
                dict(dbname=name, **{**kwargs, "user": role, "password": password}),
            )
    # Retain isolated databases until fixture stop; no deletion/reset commands.


def ingest(conn, e=None, gate=None, admission=None):
    e = e or event()
    gate = gate or Gate()
    admission = admission or Admission()
    store = PostgresStore(conn, gate, statement_timeout_ms=10000, lock_timeout_ms=5000)
    result = store.accept(e, "synthetic.ml.v1", 0, 0, BoundAuthority(admission, e))
    return store, e, result


def test_commit_then_duplicate_and_conflict(db):
    conn, owner, _ = db
    store, e, _ = ingest(conn)
    assert (
        store.accept(e, "synthetic.ml.v1", 0, 1, BoundAuthority(Admission(), e))
        == "DUPLICATE"
    )
    from dataclasses import replace

    altered = replace(e, fingerprint="0" * 64)
    with pytest.raises(Conflict):
        store.accept(
            altered,
            "synthetic.ml.v1",
            0,
            1,
            BoundAuthority(Admission(), altered),
        )
    assert (
        owner.execute("SELECT count(*) AS n FROM ml_consumer.work").fetchone()["n"] == 1
    )
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        conn.execute("DELETE FROM ml_consumer.inbox")


def test_worker_replay_and_normalized_pgvector(db):
    conn, owner, _ = db
    store, e, _ = ingest(conn)
    worker = Worker(
        store,
        gate=Gate(),
        authority=Authority(),
        sources=Sources(),
        processor=Processor(Encoder()),
    )
    assert worker.once(lease_ms=10000, retry_ms=10)
    assert not worker.once(lease_ms=10000, retry_ms=10)
    row = owner.execute(
        "SELECT revision,public.vector_dims(embedding) AS dim,public.vector_norm(embedding) AS norm FROM ml_consumer.results"
    ).fetchone()
    assert row == dict(revision=1, dim=384, norm=1.0)
    assert (
        owner.execute("SELECT state FROM ml_consumer.work").fetchone()["state"]
        == "DONE"
    )


def test_real_pinned_e5_model_pgvector(db):
    import torch

    torch.set_num_threads(2)  # Synthetic fixture CPU allocation, not production tuning.
    encoder = E5Encoder()
    encoder.encode("Synthetic warmup, before acquiring a work lease.")
    conn, owner, _ = db
    store, e, _ = ingest(conn)
    Worker(
        store,
        gate=Gate(),
        authority=Authority(),
        sources=Sources(),
        processor=Processor(encoder),
    ).once(lease_ms=60000, retry_ms=10)
    row = owner.execute(
        "SELECT public.vector_dims(embedding) AS dim,public.vector_norm(embedding) AS norm FROM ml_consumer.results"
    ).fetchone()
    assert row["dim"] == 384 and abs(row["norm"] - 1) < 0.00001


def test_stale_event_and_owner_transfer_cannot_overwrite(db):
    conn, owner, _ = db
    store, e, _ = ingest(conn)
    ticket = store.claim(10000)
    newer = event(version=2)
    store.accept(newer, "synthetic.ml.v1", 0, 1, BoundAuthority(Admission(), newer))
    snapshot = Sources().resolve(e, "embedding")
    assert (
        store.finish(
            ticket,
            e,
            snapshot,
            Processor(Encoder()).process(snapshot, "embedding"),
            BoundAuthority(Admission(), e),
        )
        == "STALE"
    )
    assert (
        owner.execute("SELECT count(*) AS n FROM ml_consumer.results").fetchone()["n"]
        == 0
    )
    from dataclasses import replace

    transferred = replace(event(), source=replace(e.source, owner=str(uuid4())))
    with pytest.raises(Conflict):
        store.accept(
            transferred,
            "synthetic.ml.v1",
            0,
            2,
            BoundAuthority(Admission(), transferred),
        )


def test_revoked_after_lock_wait_no_publication(db):
    conn, owner, kwargs = db
    admission = Admission()
    store, e, _ = ingest(conn, admission=admission)
    ticket = store.claim(10000)
    snapshot = Sources().resolve(e, "embedding")
    result = Processor(Encoder()).process(snapshot, "embedding")
    owner.execute("BEGIN")
    owner.execute("SELECT * FROM ml_consumer.sources FOR UPDATE")
    started = threading.Event()
    out = []

    def run():
        with psycopg.connect(**kwargs) as other:
            started.set()
            try:
                PostgresStore(
                    other, Gate(), statement_timeout_ms=10000, lock_timeout_ms=5000
                ).finish(ticket, e, snapshot, result, BoundAuthority(admission, e))
            except Exception as exc:
                out.append(exc)

    thread = threading.Thread(target=run)
    thread.start()
    assert started.wait(3)
    # Observe the actual database lock wait, not a timing-only sleep assertion.
    import time

    deadline = time.monotonic() + 5
    while not owner.execute(
        "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND pid<>pg_backend_pid()) AS waiting"
    ).fetchone()["waiting"]:
        assert time.monotonic() < deadline
        time.sleep(0.01)
    admission.enabled = False
    owner.execute("COMMIT")
    thread.join(5)
    assert not thread.is_alive() and isinstance(out[0], Unavailable)
    assert (
        owner.execute("SELECT count(*) AS n FROM ml_consumer.results").fetchone()["n"]
        == 0
    )
    assert (
        owner.execute("SELECT state FROM ml_consumer.work").fetchone()["state"]
        == "CLAIMED"
    )


def test_expired_claim_and_reclaimed_worker_fenced(db):
    conn, owner, _ = db
    store, e, _ = ingest(conn)
    old = store.claim(10000)
    owner.execute(
        "UPDATE ml_consumer.work SET lease_until=clock_timestamp()-interval '1 second'"
    )
    new = store.claim(10000)
    assert old["claim_id"] != new["claim_id"]
    snapshot = Sources().resolve(e, "embedding")
    with pytest.raises(Unavailable):
        store.finish(
            old,
            e,
            snapshot,
            Processor(Encoder()).process(snapshot, "embedding"),
            BoundAuthority(Admission(), e),
        )
    store.retry(old, 10)
    assert (
        owner.execute("SELECT claim_id FROM ml_consumer.work").fetchone()["claim_id"]
        == new["claim_id"]
    )


def test_lost_commit_ack_retry_cannot_resurrect(db):
    conn, owner, _ = db
    store, e, _ = ingest(conn)
    ticket = store.claim(10000)
    snapshot = Sources().resolve(e, "embedding")
    store.finish(
        ticket,
        e,
        snapshot,
        Processor(Encoder()).process(snapshot, "embedding"),
        BoundAuthority(Admission(), e),
    )
    store.retry(ticket, 10)  # caller did not see the successful ACK
    assert (
        owner.execute("SELECT state FROM ml_consumer.work").fetchone()["state"]
        == "DONE"
    )
    assert (
        owner.execute("SELECT count(*) AS n FROM ml_consumer.results").fetchone()["n"]
        == 1
    )


def test_deleted_source_never_resurrected_by_later_event(db):
    conn, owner, _ = db
    store, e, _ = ingest(conn)
    Worker(
        store,
        gate=Gate(),
        authority=Authority(),
        sources=Sources({}, "DELETED"),
        processor=Processor(),
    ).once(lease_ms=10000, retry_ms=10)
    newer = event(version=2)
    store.accept(newer, "synthetic.ml.v1", 0, 1, BoundAuthority(Admission(), newer))
    Worker(
        store,
        gate=Gate(),
        authority=Authority(),
        sources=Sources(),
        processor=Processor(Encoder()),
    ).once(lease_ms=10000, retry_ms=10)
    assert (
        owner.execute("SELECT count(*) AS n FROM ml_consumer.results").fetchone()["n"]
        == 0
    )


def test_database_gate_capacity_and_ambient_transaction_denied(db):
    conn, owner, _ = db
    gate = Gate()
    store = PostgresStore(conn, gate, statement_timeout_ms=10000, lock_timeout_ms=5000)
    e = event()
    bound = BoundAuthority(Admission(), e)
    owner.execute("UPDATE ml_consumer.control SET enabled=false")
    with pytest.raises(Unavailable):
        store.accept(e, "synthetic.ml.v1", 0, 0, bound)
    owner.execute("UPDATE ml_consumer.control SET enabled=true,retained_limit=1")
    store.accept(e, "synthetic.ml.v1", 0, 0, bound)
    with pytest.raises(Unavailable):
        store.accept(event(), "synthetic.ml.v1", 0, 1, bound)
    conn.execute("BEGIN")
    with pytest.raises(Unavailable):
        store.claim(1000)
    conn.execute("ROLLBACK")


def test_private_review_requires_current_policy(db):
    conn, owner, _ = db
    store, e, _ = ingest(conn, event(kind="review", purposes=["sentiment"]))
    worker = Worker(
        store,
        gate=Gate(),
        authority=Authority(),
        sources=Sources({"text": "Great payment", "language": "en"}),
        processor=Processor(),
    )
    with pytest.raises(Unavailable):
        worker.once(lease_ms=10000, retry_ms=1)
    assert (
        owner.execute("SELECT count(*) AS n FROM ml_consumer.results").fetchone()["n"]
        == 0
    )


def test_real_kafka_ack_restart_dedup(db, config):
    import time

    from kafka import KafkaAdminClient, KafkaConsumer, KafkaProducer, TopicPartition
    from kafka.admin import NewTopic

    conn, owner, _ = db
    bootstrap = f"127.0.0.1:{config['kport']}"
    topic = "synthetic-" + uuid4().hex
    group = "synthetic-" + uuid4().hex
    admin = KafkaAdminClient(bootstrap_servers=bootstrap)
    admin.create_topics([NewTopic(topic, 1, 1)])
    admin.close()
    value = canonical(envelope()).encode()
    e = decode(value)
    producer = KafkaProducer(bootstrap_servers=bootstrap, acks="all")
    producer.send(topic, key=e.source.id.encode(), value=value).get(timeout=10)
    producer.close()
    consumer = KafkaConsumer(
        topic,
        bootstrap_servers=bootstrap,
        group_id=group,
        enable_auto_commit=False,
        auto_offset_reset="earliest",
    )
    ingress = Ingress(
        PostgresStore(conn, Gate(), statement_timeout_ms=10000, lock_timeout_ms=5000),
        TopicBinding(topic, "ml-service", ("ml.processing.requested",)),
        Gate(),
        Authority(),
    )
    receiver = KafkaReceiver(consumer, ingress)
    deadline = time.monotonic() + 20
    while not receiver.once(500):
        assert time.monotonic() < deadline
    partition = TopicPartition(topic, 0)
    assert consumer.committed(partition) == 1
    consumer.seek(
        partition, 0
    )  # simulate response/offset-ack loss after durable accept
    assert receiver.once(2000)
    consumer.close()
    assert (
        owner.execute("SELECT count(*) AS n FROM ml_consumer.inbox").fetchone()["n"]
        == 1
    )


def test_source_replica_lag_retains_pending_work(db):
    conn, owner, _ = db
    store, e, _ = ingest(conn, event(version=2))
    worker = Worker(
        store,
        gate=Gate(),
        authority=Authority(),
        sources=Sources(version=1),
        processor=Processor(Encoder()),
    )
    with pytest.raises(Unavailable):
        worker.once(lease_ms=10000, retry_ms=10)
    assert (
        owner.execute("SELECT state FROM ml_consumer.work").fetchone()["state"]
        == "PENDING"
    )
    assert (
        owner.execute("SELECT count(*) AS n FROM ml_consumer.results").fetchone()["n"]
        == 0
    )


def test_atomic_rollback_if_lease_expires_during_result_write(db):
    conn, owner, _ = db
    store, e, _ = ingest(conn)
    ticket = store.claim(500)
    owner.execute(
        "CREATE FUNCTION ml_consumer.delay_result() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.6); RETURN NEW; END; $$"
    )
    owner.execute(
        "CREATE TRIGGER synthetic_delay BEFORE INSERT ON ml_consumer.results FOR EACH ROW EXECUTE FUNCTION ml_consumer.delay_result()"
    )
    snapshot = Sources().resolve(e, "embedding")
    with pytest.raises(Unavailable):
        store.finish(
            ticket,
            e,
            snapshot,
            Processor(Encoder()).process(snapshot, "embedding"),
            BoundAuthority(Admission(), e),
        )
    assert (
        owner.execute("SELECT count(*) AS n FROM ml_consumer.results").fetchone()["n"]
        == 0
    )
    assert (
        owner.execute("SELECT state FROM ml_consumer.work").fetchone()["state"]
        == "CLAIMED"
    )


def test_runtime_cannot_enable_database_gate_or_change_retained_limit(db):
    conn, owner, _ = db
    for statement in (
        "UPDATE ml_consumer.control SET enabled=true",
        "UPDATE ml_consumer.control SET retained_limit=1000000",
    ):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            conn.execute(statement)


def test_concurrent_event_replay_has_one_atomic_work_item(db):
    from concurrent.futures import ThreadPoolExecutor

    conn, owner, kwargs = db
    e = event()
    barrier = threading.Barrier(2)

    def run(_):
        with psycopg.connect(**kwargs) as other:
            store = PostgresStore(
                other, Gate(), statement_timeout_ms=10000, lock_timeout_ms=5000
            )
            barrier.wait(timeout=5)
            return store.accept(
                e, "synthetic.ml.v1", 0, 0, BoundAuthority(Admission(), e)
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(run, range(2)))
    assert sorted(results) == ["ACCEPTED", "DUPLICATE"]
    assert (
        owner.execute("SELECT count(*) AS n FROM ml_consumer.inbox").fetchone()["n"]
        == 1
    )
    assert (
        owner.execute("SELECT count(*) AS n FROM ml_consumer.work").fetchone()["n"] == 1
    )


def test_sql_lock_budget_rolls_back_without_admission(db):
    conn, owner, _ = db
    e = event()
    store = PostgresStore(conn, Gate(), statement_timeout_ms=1000, lock_timeout_ms=50)
    owner.execute("BEGIN")
    owner.execute("SELECT * FROM ml_consumer.control FOR UPDATE")
    try:
        with pytest.raises(psycopg.errors.LockNotAvailable):
            store.accept(e, "synthetic.ml.v1", 0, 0, BoundAuthority(Admission(), e))
    finally:
        owner.execute("ROLLBACK")
    assert (
        owner.execute("SELECT count(*) AS n FROM ml_consumer.inbox").fetchone()["n"]
        == 0
    )


def test_admission_and_claim_cannot_be_rebound(db):
    from dataclasses import replace

    conn, owner, _ = db
    store, e, _ = ingest(conn)
    with pytest.raises(Unavailable):
        store.accept(event(), "synthetic.ml.v1", 0, 1, BoundAuthority(Admission(), e))
    ticket = store.claim(10000)
    forged = replace(e, purposes=("risk",))
    snapshot = Sources({}).resolve(e, "embedding")
    with pytest.raises(Conflict):
        store.finish(
            {**ticket, "purpose": "risk"},
            forged,
            snapshot,
            None,
            BoundAuthority(Admission(), forged),
        )
    assert (
        owner.execute("SELECT state FROM ml_consumer.work").fetchone()["state"]
        == "CLAIMED"
    )
    assert (
        owner.execute("SELECT count(*) AS n FROM ml_consumer.results").fetchone()["n"]
        == 0
    )


@pytest.mark.parametrize("visibility", ["HIDDEN", "DELETED"])
@pytest.mark.parametrize(
    "kind,purpose", [("worker", "embedding"), ("review", "sentiment")]
)
def test_newer_withdrawal_purges_cache_from_older_queued_event(
    db, visibility, kind, purpose
):
    conn, owner, _ = db
    cached = event(kind=kind, purposes=[purpose])
    store, _, _ = ingest(conn, cached)
    payload = (
        {"text": "Synthetic positive review", "language": "en"}
        if kind == "review"
        else {"text": "Synthetic worker"}
    )
    visible = Sources(payload, "PRIVATE_ML_APPROVED" if kind == "review" else "VISIBLE")
    worker = Worker(
        store,
        gate=Gate(),
        authority=Authority(),
        sources=visible,
        processor=Processor(Encoder()),
    )
    assert worker.once(lease_ms=10000, retry_ms=10)
    artifact = owner.execute(
        "SELECT revision,purpose FROM ml_consumer.results"
    ).fetchone()
    assert artifact == {"revision": 1, "purpose": purpose}

    queued = event(
        kind=kind, purposes=[purpose]
    )  # distinct event identity, same revision 1
    store.accept(queued, "synthetic.ml.v1", 0, 1, BoundAuthority(Admission(), queued))
    ticket = store.claim(10000)
    snapshot = Sources({}, visibility, version=2).resolve(queued, purpose)
    assert (
        store.finish(
            ticket, queued, snapshot, None, BoundAuthority(Admission(), queued)
        )
        == "STALE"
    )
    assert (
        owner.execute("SELECT count(*) AS n FROM ml_consumer.results").fetchone()["n"]
        == 0
    )
    assert owner.execute(
        "SELECT revision,deleted FROM ml_consumer.sources"
    ).fetchone() == {"revision": 2, "deleted": visibility == "DELETED"}

    # Lost settlement acknowledgement/replay must not resurrect artifacts or work.
    store.retry(ticket, 10)
    assert (
        store.accept(
            queued, "synthetic.ml.v1", 0, 2, BoundAuthority(Admission(), queued)
        )
        == "DUPLICATE"
    )
    assert (
        owner.execute(
            "SELECT state FROM ml_consumer.work WHERE id=%s", (ticket["id"],)
        ).fetchone()["state"]
        == "STALE"
    )
    assert owner.execute(
        "SELECT revision,deleted FROM ml_consumer.sources"
    ).fetchone() == {"revision": 2, "deleted": visibility == "DELETED"}


@pytest.mark.parametrize("visibility", ["HIDDEN", "DELETED"])
def test_withdrawal_never_decreases_a_higher_revision_fence(db, visibility):
    conn, owner, _ = db
    store, queued, _ = ingest(conn)
    ticket = store.claim(10000)
    latest = event(version=3)
    store.accept(latest, "synthetic.ml.v1", 0, 1, BoundAuthority(Admission(), latest))
    Worker(
        store,
        gate=Gate(),
        authority=Authority(),
        sources=Sources(),
        processor=Processor(Encoder()),
    ).once(lease_ms=10000, retry_ms=10)
    assert (
        owner.execute("SELECT revision FROM ml_consumer.results").fetchone()["revision"]
        == 3
    )
    snapshot = Sources({}, visibility, version=2).resolve(queued, "embedding")
    assert (
        store.finish(
            ticket, queued, snapshot, None, BoundAuthority(Admission(), queued)
        )
        == "STALE"
    )
    assert (
        owner.execute("SELECT count(*) AS n FROM ml_consumer.results").fetchone()["n"]
        == 0
    )
    assert owner.execute(
        "SELECT revision,deleted FROM ml_consumer.sources"
    ).fetchone() == {"revision": 3, "deleted": visibility == "DELETED"}


def test_nonwithdrawal_old_snapshot_preserves_latest_artifact(db):
    conn, owner, _ = db
    store, queued, _ = ingest(conn)
    ticket = store.claim(10000)
    latest = event(version=2)
    store.accept(latest, "synthetic.ml.v1", 0, 1, BoundAuthority(Admission(), latest))
    Worker(
        store,
        gate=Gate(),
        authority=Authority(),
        sources=Sources(),
        processor=Processor(Encoder()),
    ).once(lease_ms=10000, retry_ms=10)
    before = owner.execute(
        "SELECT revision,source_fingerprint,embedding::text FROM ml_consumer.results"
    ).fetchone()
    snapshot = Sources().resolve(queued, "embedding")
    assert (
        store.finish(
            ticket,
            queued,
            snapshot,
            Processor(Encoder()).process(snapshot, "embedding"),
            BoundAuthority(Admission(), queued),
        )
        == "STALE"
    )
    assert (
        owner.execute(
            "SELECT revision,source_fingerprint,embedding::text FROM ml_consumer.results"
        ).fetchone()
        == before
    )
    assert before["revision"] == 2
    assert owner.execute(
        "SELECT revision,deleted FROM ml_consumer.sources"
    ).fetchone() == {"revision": 2, "deleted": False}
