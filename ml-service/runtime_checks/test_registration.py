"""Real PG control/lock checks; no pgvector, Kafka or live authority claim.

Requires an explicitly owned fixture config, never shared development settings.
Only the control-table prefix of the migration is exercised by these checks.
"""

import json
import os
import threading
import time
from pathlib import Path
from uuid import uuid4

import psycopg
import pytest
from psycopg import sql
from psycopg.rows import dict_row

from app.event_consumers.contracts import Unavailable
from app.event_consumers.postgres import PostgresStore
from consumer_checks.support import Gate


@pytest.fixture
def database():
    path = Path(os.environ["MEMBER4_RUNTIME_CHECK_CONFIG"]).resolve()
    config = json.loads(path.read_text())
    fixture_shapes = {
        "owned-member4-slice3-postgres-test": ("pgdata", "slice3_admin"),
        "owned-member4-slice4-postgres-test": ("postgres-data", "slice4_fixture"),
    }
    cluster_name, user = fixture_shapes[config["purpose"]]
    cluster = Path(config["cluster"]).resolve()
    assert cluster.parent == path.parent and cluster.name == cluster_name
    assert (cluster / "PG_VERSION").read_text().strip() == "17"
    options = dict(
        host="127.0.0.1",
        port=config["port"],
        user=user,
        password=config["password"],
        connect_timeout=3,
        autocommit=True,
        row_factory=dict_row,
    )
    name = "slice3_ml_" + uuid4().hex
    with psycopg.connect(dbname="postgres", **options) as admin:
        admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
    with psycopg.connect(dbname=name, **options) as connection:
        ddl = (
            Path(__file__).parents[1] / "migrations/001_event_consumers.sql"
        ).read_text()
        connection.execute(ddl.split("CREATE TABLE ml_consumer.sources")[0])
        yield connection, dict(dbname=name, **options)
    # No deletion: stopped with the one owned fixture after verification.


def store(connection, gate):
    return PostgresStore(
        connection, gate, statement_timeout_ms=3000, lock_timeout_ms=2000
    )


def test_actual_database_defaults_deny_readiness_until_owner_configures(database):
    connection, _ = database
    with pytest.raises(Unavailable):
        store(connection, Gate()).assert_registration()
    row = connection.execute(
        "SELECT enabled,retained_limit FROM ml_consumer.control"
    ).fetchone()
    assert row == {"enabled": False, "retained_limit": None}
    connection.execute("UPDATE ml_consumer.control SET enabled=true,retained_limit=10")
    store(connection, Gate()).assert_registration()
    connection.execute("UPDATE ml_consumer.control SET enabled=false")
    with pytest.raises(Unavailable):
        store(connection, Gate()).assert_registration()


def test_readiness_revocation_after_observed_database_lock_wait_denies(database):
    connection, options = database
    connection.execute("UPDATE ml_consumer.control SET enabled=true,retained_limit=10")
    gate, outcome = Gate(), []
    with psycopg.connect(**options) as worker:
        pid = worker.info.backend_pid
        with connection.transaction():
            connection.execute("SELECT * FROM ml_consumer.control FOR UPDATE")

            def run():
                try:
                    store(worker, gate).assert_registration()
                except Unavailable:
                    outcome.append("DENIED")

            thread = threading.Thread(target=run)
            thread.start()
            deadline = time.monotonic() + 1.5
            while True:
                row = connection.execute(
                    "SELECT wait_event_type,pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE pid=%s",
                    (pid,),
                ).fetchone()
                if row["wait_event_type"] == "Lock" and row["blockers"]:
                    break
                assert time.monotonic() < deadline, "Expected exact worker lock wait"
                time.sleep(0.01)
            gate.enabled = False
        thread.join(5)
        assert not thread.is_alive() and outcome == ["DENIED"]
        assert worker.info.transaction_status == psycopg.pq.TransactionStatus.IDLE
