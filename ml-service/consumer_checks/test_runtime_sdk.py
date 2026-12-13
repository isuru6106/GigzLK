"""Installed SDK compatibility only; no broker or cross-service acceptance claim."""

import ssl
from types import SimpleNamespace

import kafka

from app.event_consumers.runtime import KafkaReceiver, TopicBinding
from consumer_checks.support import Gate


def test_receiver_constructor_matches_installed_kafka_three_configuration(monkeypatch):
    defaults = kafka.KafkaConsumer.DEFAULT_CONFIG.copy()
    calls = []

    def constructor(topic, **options):
        assert not set(options).difference(defaults)
        effective = {**defaults, **options}
        assert (
            effective["fetch_max_wait_ms"]
            < effective["request_timeout_ms"]
            < effective["connections_max_idle_ms"]
        )
        assert effective["session_timeout_ms"] < effective["request_timeout_ms"]
        assert effective["bootstrap_timeout_ms"] == 3000
        assert effective["request_timeout_ms"] == 15000
        assert effective["session_timeout_ms"] == 10000
        assert effective["max_poll_records"] == 1
        assert effective["enable_auto_commit"] is False
        calls.append(topic)
        return SimpleNamespace()

    monkeypatch.setattr(kafka, "KafkaConsumer", constructor)
    receiver = KafkaReceiver.connect(
        bootstrap_servers=("synthetic.invalid:9093",),
        group_id="synthetic-sdk-check",
        ingress=SimpleNamespace(
            gate=Gate(),
            binding=TopicBinding(
                "synthetic.ml.v1", "ml-service", ("ml.processing.requested",)
            ),
        ),
        ssl_context=ssl.create_default_context(),
    )
    assert calls == ["synthetic.ml.v1"] and receiver.client is not None
