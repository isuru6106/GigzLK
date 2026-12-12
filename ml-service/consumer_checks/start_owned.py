"""Start ONLY fresh nonce-owned disposable fixtures. No shared Compose or volumes."""

import json
import os
import secrets
import socket
import subprocess
import tempfile
import time
from pathlib import Path
from uuid import uuid4


def command(*args, **kwargs):
    return subprocess.run(
        ["docker", *args], check=True, capture_output=True, text=True, **kwargs
    ).stdout.strip()


def port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def main():
    nonce = uuid4().hex
    pg = "member4-ml-pg-" + nonce[:12]
    kafka = "member4-ml-kafka-" + nonce[:12]
    pgport, kport = port(), port()
    password = secrets.token_hex(24)
    path = Path(tempfile.gettempdir()) / ("member4-ml-fixtures-" + nonce + ".json")
    # Docker receives secrets through subprocess environment, never CLI arguments.
    env = {**os.environ, "POSTGRES_PASSWORD": password}
    command(
        "run",
        "-d",
        "--name",
        pg,
        "--label",
        "member4.fixture=" + nonce,
        "--tmpfs",
        "/var/lib/postgresql/data:rw",
        "-p",
        f"127.0.0.1:{pgport}:5432",
        "-e",
        "POSTGRES_PASSWORD",
        "pgvector/pgvector:0.8.7-pg17-bookworm",
        env=env,
    )
    kafka_env = {
        "KAFKA_NODE_ID": "1",
        "KAFKA_PROCESS_ROLES": "broker,controller",
        "KAFKA_LISTENERS": "HOST://:9092,CONTROLLER://:9093",
        "KAFKA_ADVERTISED_LISTENERS": f"HOST://127.0.0.1:{kport}",
        "KAFKA_LISTENER_SECURITY_PROTOCOL_MAP": "HOST:PLAINTEXT,CONTROLLER:PLAINTEXT",
        "KAFKA_INTER_BROKER_LISTENER_NAME": "HOST",
        "KAFKA_CONTROLLER_LISTENER_NAMES": "CONTROLLER",
        "KAFKA_CONTROLLER_QUORUM_VOTERS": "1@localhost:9093",
        "KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR": "1",
        "KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR": "1",
        "KAFKA_TRANSACTION_STATE_LOG_MIN_ISR": "1",
        "KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS": "0",
        "KAFKA_AUTO_CREATE_TOPICS_ENABLE": "false",
        "KAFKA_HEAP_OPTS": "-Xms256m -Xmx512m",
    }
    args = [
        "run",
        "-d",
        "--name",
        kafka,
        "--label",
        "member4.fixture=" + nonce,
        "-p",
        f"127.0.0.1:{kport}:9092",
    ]
    for key, value in kafka_env.items():
        args += ["-e", f"{key}={value}"]
    command(*args, "apache/kafka:4.3.1")
    config = dict(
        nonce=nonce, pg=pg, kafka=kafka, pgport=pgport, kport=kport, password=password
    )
    path.write_text(json.dumps(config))
    # Readiness has a hard deadline, does not reset or migrate existing resources.
    import psycopg
    from kafka import KafkaAdminClient

    deadline = time.monotonic() + 90
    while True:
        try:
            with psycopg.connect(
                host="127.0.0.1",
                port=pgport,
                user="postgres",
                password=password,
                dbname="postgres",
                connect_timeout=2,
            ):
                pass
            admin = KafkaAdminClient(
                bootstrap_servers=f"127.0.0.1:{kport}", request_timeout_ms=3000
            )
            admin.close()
            break
        except Exception:
            if time.monotonic() > deadline:
                raise RuntimeError(
                    "Owned fixture readiness failed; retained for inspection"
                ) from None
            time.sleep(1)
    print(str(path))  # only path; never credentials


if __name__ == "__main__":
    main()
