"""Disposable real process faults; synthetic sources only, no network/model assets."""
import asyncio
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from time import monotonic

import pytest
from fastapi.testclient import TestClient
from test_ml_failure_matrix import WorkerStoreFixture

from app.event_consumers.contracts import Unavailable
from app.event_consumers.inference import InferenceUnavailable, IsolatedProcessor
from app.event_consumers.processing import Processor
from app.event_consumers.runtime import Worker
from app.main import create_app
from consumer_checks.support import Admission, Authority, Gate, Sources, event


@pytest.fixture
def processors():
    values = []
    yield values
    for processor in values:
        processor.close()


def make(processors, **kwargs):
    value = IsolatedProcessor(**kwargs)
    processors.append(value)
    return value


def snapshot():
    return Sources({"text": "Prompt helpful service", "language": "en"},
                   "PRIVATE_ML_APPROVED").resolve(event(kind="review", purposes=["sentiment"]), "sentiment")


def fault(monkeypatch, processor, script):
    children, arrived = [], Event()

    def launch():
        child = subprocess.Popen([sys.executable, "-B", "-c", script],
                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                 stderr=subprocess.DEVNULL)
        children.append(child)
        arrived.set()
        return child

    monkeypatch.setattr(processor, "_launch", launch)
    return children, arrived


SLEEP = "import sys,time; sys.stdin.buffer.read(); time.sleep(60)"


def test_real_child_preserves_existing_sentiment_scoring(processors):
    processor = make(processors, timeout_ms=10000)
    assert processor.process(snapshot(), "sentiment") == Processor().process(snapshot(), "sentiment")
    processor.close()
    assert not processor._jobs


def test_missing_encoder_degrades_without_fabricated_score(processors):
    processor = make(processors, timeout_ms=10000)
    with pytest.raises(InferenceUnavailable, match="^ML_INFERENCE_UNAVAILABLE$"):
        processor.process(Sources().resolve(event(), "embedding"), "embedding")


def test_hung_child_deadline_does_not_stall_async_health_or_other_request(monkeypatch, processors):
    processor = make(processors, timeout_ms=500, max_workers=2)
    children, arrived = fault(monkeypatch, processor, SLEEP)

    async def exercise():
        started = monotonic()
        pending = asyncio.create_task(processor.aprocess(snapshot(), "sentiment"))
        while not arrived.is_set():
            await asyncio.sleep(0.002)
        app = create_app()
        messages = []

        async def receive():
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(message):
            messages.append(message)

        scope = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1",
                 "method": "GET", "path": "/health/live", "raw_path": b"/health/live",
                 "query_string": b"", "headers": [], "scheme": "http",
                 "server": ("fixture", 80), "client": ("fixture", 1), "root_path": ""}
        await asyncio.wait_for(app(scope, receive, send), 0.1)
        assert messages[0]["status"] == 200
        assert json.loads(messages[1]["body"]) == {"status": "UP", "service": "ml-service"}
        assert await asyncio.wait_for(asyncio.sleep(0, result="other"), 0.1) == "other"
        with pytest.raises(InferenceUnavailable, match="^ML_INFERENCE_DEADLINE$"):
            await pending
        assert monotonic() - started < 1.5
        await processor.aclose()

    asyncio.run(exercise())
    assert children and all(c.poll() is not None for c in children)
    with TestClient(create_app()) as client:
        assert client.get("/health/live").status_code == 200


def test_capacity_reservation_and_reclaim_after_kill(monkeypatch, processors):
    processor = make(processors, timeout_ms=500)
    children, arrived = fault(monkeypatch, processor, SLEEP)
    original = IsolatedProcessor._launch.__get__(processor)
    with ThreadPoolExecutor(max_workers=1) as executor:
        first = executor.submit(processor.process, snapshot(), "sentiment")
        assert arrived.wait(2)
        started = monotonic()
        with pytest.raises(InferenceUnavailable, match="^ML_INFERENCE_CAPACITY$"):
            processor.process(snapshot(), "sentiment")
        assert monotonic() - started < 0.1
        with pytest.raises(InferenceUnavailable):
            first.result(timeout=2)
    # Wait for supervisor's actual reap, never for a guessed elapsed sleep.
    with processor._lock:
        jobs = list(processor._jobs.values())
    for job in jobs:
        with pytest.raises(InferenceUnavailable):
            job.result(timeout=2)
    assert len(children) == 1 and children[0].poll() is not None
    monkeypatch.setattr(processor, "_launch", original)
    processor.timeout_ms = 10000
    assert processor.process(snapshot(), "sentiment") == Processor().process(snapshot(), "sentiment")


@pytest.mark.parametrize("script", ["import os; os._exit(17)", "print('AUDIT_SENTINEL_SECRET')",
                                    "raise RuntimeError('AUDIT_SENTINEL_SECRET')"])
def test_crash_or_bad_reply_sanitized_then_recovers(monkeypatch, processors, script):
    processor = make(processors, timeout_ms=10000)
    original = processor._launch
    children, _ = fault(monkeypatch, processor, script)
    with pytest.raises(InferenceUnavailable) as caught:
        processor.process(snapshot(), "sentiment")
    assert str(caught.value) == "ML_INFERENCE_UNAVAILABLE"
    assert "AUDIT_SENTINEL" not in repr(caught.value) and caught.value.__cause__ is None
    assert all(c.poll() is not None for c in children)
    monkeypatch.setattr(processor, "_launch", original)
    assert processor.process(snapshot(), "sentiment") == Processor().process(snapshot(), "sentiment")


def test_async_cancel_kills_child_without_unhandled_late_error(monkeypatch, processors):
    processor = make(processors, timeout_ms=10000)
    children, arrived = fault(monkeypatch, processor, SLEEP)

    async def exercise():
        errors = []
        asyncio.get_running_loop().set_exception_handler(lambda _, context: errors.append(context))
        task = asyncio.create_task(processor.aprocess(snapshot(), "sentiment"))
        while not arrived.is_set():
            await asyncio.sleep(0.002)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        await processor.aclose()
        await asyncio.sleep(0)
        assert errors == []
    asyncio.run(exercise())
    assert all(c.poll() is not None for c in children) and not processor._jobs


def test_sync_call_from_event_loop_rejected_before_launch(processors):
    processor = make(processors)

    async def exercise():
        with pytest.raises(InferenceUnavailable, match="^ML_INFERENCE_ASYNC_REQUIRED$"):
            processor.process(snapshot(), "sentiment")
        assert not processor._jobs
    asyncio.run(exercise())


def test_late_success_after_timeout_never_disclosed(monkeypatch, processors):
    processor = make(processors, timeout_ms=200)
    reply = json.dumps({"result_json": '{"synthetic":true}', "vector": None})
    children, _ = fault(monkeypatch, processor,
                        "import sys,time; sys.stdin.buffer.read(); time.sleep(1); print(" + repr(reply) + ")")
    with pytest.raises(InferenceUnavailable, match="^ML_INFERENCE_DEADLINE$"):
        processor.process(snapshot(), "sentiment")
    processor.close()
    assert all(c.poll() is not None for c in children)


@pytest.mark.parametrize("withdrawal", ["gate", "grant"])
def test_parent_revocation_after_inference_prevents_settlement(monkeypatch, processors, withdrawal):
    processor = make(processors, timeout_ms=10000)
    reply = json.dumps({"result_json": '{"synthetic":true}', "vector": None})
    children, arrived = fault(monkeypatch, processor,
                              "import sys,time; sys.stdin.buffer.read(); time.sleep(0.3); print(" + repr(reply) + ")")
    gate, admission = Gate(), Admission()
    store = WorkerStoreFixture(event(kind="review", purposes=["sentiment"]))
    worker = Worker(store, gate=gate, authority=Authority(admission),
                    sources=Sources({"text": "fixture", "language": "en"}, "PRIVATE_ML_APPROVED"), processor=processor)
    with ThreadPoolExecutor(max_workers=1) as executor:
        pending = executor.submit(worker.once, lease_ms=30000, retry_ms=100)
        assert arrived.wait(2)
        if withdrawal == "gate":
            gate.enabled = False
        else:
            admission.enabled = False
        with pytest.raises(Unavailable):
            pending.result(timeout=3)
    assert store.finish_calls == [] and len(store.retries) == 1
    assert all(c.poll() is not None for c in children)


def test_worker_deadline_retries_original_ticket_without_result(monkeypatch, processors):
    processor = make(processors, timeout_ms=200)
    children, _ = fault(monkeypatch, processor, SLEEP)
    store = WorkerStoreFixture(event())
    worker = Worker(store, gate=Gate(), authority=Authority(), sources=Sources(), processor=processor)
    with pytest.raises(InferenceUnavailable, match="^ML_INFERENCE_DEADLINE$"):
        worker.once(lease_ms=1000, retry_ms=100)
    processor.close()
    assert len(store.retries) == 1 and store.finish_calls == []
    assert store.retries[0][0] is store.ticket and all(c.poll() is not None for c in children)


@pytest.mark.parametrize("settings", [{"max_workers": 0}, {"max_workers": True}, {"timeout_ms": 0},
                                      {"timeout_ms": 30001}, {"mode": "AUDIT_SENTINEL"}])
def test_invalid_settings_fixed_error(settings):
    with pytest.raises(InferenceUnavailable, match="^ML_INFERENCE_CONFIGURATION$"):
        IsolatedProcessor(**settings)


def test_closed_instance_cannot_launch(processors):
    processor = make(processors)
    processor.close()
    with pytest.raises(InferenceUnavailable, match="^ML_INFERENCE_UNAVAILABLE$"):
        processor.process(snapshot(), "sentiment")

def test_concurrent_async_requests_never_exceed_capacity(monkeypatch, processors):
    processor = make(processors, timeout_ms=500, max_workers=2)
    children, _ = fault(monkeypatch, processor, SLEEP)

    async def exercise():
        results = await asyncio.gather(*(processor.aprocess(snapshot(), "sentiment")
                                         for _ in range(8)), return_exceptions=True)
        assert sum(str(r) == "ML_INFERENCE_CAPACITY" for r in results) == 6
        assert sum(str(r) == "ML_INFERENCE_DEADLINE" for r in results) == 2
        await processor.aclose()
    asyncio.run(exercise())
    assert len(children) == 2 and all(c.poll() is not None for c in children)


def test_explicit_attachment_rejects_raw_processor_and_lease_overrun():
    from test_consumer_composition import configuration, ports

    from app.event_consumers.composition import attach_consumer

    calls, args = ports()
    args["processor"].close()
    args["processor"] = Processor()
    with pytest.raises(Unavailable):
        attach_consumer(configuration(), **args)
    assert calls == []
    calls, args = ports()
    try:
        with pytest.raises(Unavailable):
            attach_consumer(configuration(lease_ms=1000), **args)
        assert calls == []
    finally:
        args["processor"].close()

def test_os_cleanup_refusal_quarantines_and_retains_exact_handle(monkeypatch, processors):
    from types import SimpleNamespace

    processor = make(processors, timeout_ms=20)

    class RefusedChild:
        returncode = None
        allow_kill = False
        closed = 0

        def close_pipe(self):
            self.closed += 1

        def poll(self):
            return self.returncode

        def kill(self):
            if not self.allow_kill:
                raise OSError("AUDIT_SENTINEL_PRIVATE_OS_ERROR")
            self.returncode = -9

        def communicate(self, *_args, **_kwargs):
            if self.returncode is None:
                raise subprocess.TimeoutExpired("fixture", 0.01)
            return b"", b""

    child = RefusedChild()
    child.stdin = SimpleNamespace(close=child.close_pipe)
    child.stdout = SimpleNamespace(close=child.close_pipe)
    monkeypatch.setattr(processor, "_launch", lambda: child)
    with pytest.raises(InferenceUnavailable):
        processor.process(snapshot(), "sentiment")
    with pytest.raises(InferenceUnavailable, match="^ML_INFERENCE_CLEANUP$"):
        processor.close()
    assert processor._quarantined and processor._unreaped == [child] and child.closed == 0
    with pytest.raises(InferenceUnavailable, match="^ML_INFERENCE_UNAVAILABLE$"):
        processor.process(snapshot(), "sentiment")
    child.allow_kill = True
    processor.close()
    assert processor._unreaped == [] and child.closed == 2 and child.returncode == -9
