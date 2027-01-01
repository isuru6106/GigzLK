"""Real owned processes; synthetic inputs only, never live authority/model claims."""

import asyncio
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from time import monotonic, sleep

import pytest
from test_ml_failure_matrix import WorkerStoreFixture

from app.event_consumers.contracts import Unavailable
from app.event_consumers.inference import InferenceUnavailable
from app.event_consumers.prewarmed import PersistentProcessor
from app.event_consumers.processing import Processor
from app.event_consumers.runtime import Worker
from app.main import create_app
from consumer_checks.support import Admission, Authority, Gate, Sources, event


@pytest.fixture
def owned():
    values = []
    yield values
    for value in values:
        value.close()


def make(owned, **kwargs):
    value = PersistentProcessor(startup_timeout_ms=10000, **kwargs)
    owned.append(value)
    return value


def snapshot():
    return Sources(
        {"text": "helpful synthetic service", "language": "en"}, "PRIVATE_ML_APPROVED"
    ).resolve(event(kind="review", purposes=["sentiment"]), "sentiment")


def fault(monkeypatch, processor, scenario, *, recover=True):
    children = []
    original = processor._launch

    def launch():
        if recover and children:
            child = original()
        else:
            child = subprocess.Popen(
                [
                    sys.executable,
                    "-B",
                    str(Path(__file__).parent / "fixtures/persistent_child_fixture.py"),
                    scenario,
                ],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
            )
        children.append(child)
        return child

    monkeypatch.setattr(processor, "_launch", launch)
    return children


def wait_ready(processor, timeout=10):
    end = monotonic() + timeout
    while not processor.readiness()["ready"]:
        assert monotonic() < end, processor.readiness()
        sleep(0.01)


def test_construction_is_default_closed_and_warm_reuses_same_real_process(owned):
    p = make(owned)
    assert p.readiness()["state"] == "unconfigured" and p._actors == []
    with pytest.raises(InferenceUnavailable, match="ML_INFERENCE_NOT_READY"):
        p.process(snapshot(), "sentiment")
    p.warm()
    pid = p._slots[0].child.pid
    assert p.readiness()["state"] == "ready"
    for _ in range(4):
        assert p.process(snapshot(), "sentiment") == Processor().process(
            snapshot(), "sentiment"
        )
        assert p._slots[0].child.pid == pid
        assert p._slots[0].task is None and p._slots[0].pending_io is None
    p.close()
    assert p.readiness()["state"] == "closed" and p._slots[0].child is None


@pytest.mark.parametrize(
    "scenario", ["startup-hang", "startup-crash", "wrong-revision"]
)
def test_startup_deadline_crash_and_revision_fail_closed(monkeypatch, owned, scenario):
    p = PersistentProcessor(startup_timeout_ms=150)
    owned.append(p)
    children = fault(monkeypatch, p, scenario, recover=False)
    started = monotonic()
    with pytest.raises(InferenceUnavailable, match="ML_INFERENCE_STARTUP"):
        p.warm()
    assert monotonic() - started < 1.5
    assert p.readiness()["ready"] is False
    with pytest.raises(InferenceUnavailable):
        p.process(snapshot(), "sentiment")
    p.close()
    assert all(c.poll() is not None for c in children)
    assert len(children) == 1


@pytest.mark.parametrize("kind", ["missing", "wrong-revision", "corrupt"])
def test_actual_e5_cache_failure_denies_before_model_import(
    monkeypatch, tmp_path, owned, kind
):
    cache = tmp_path / "hf"
    root = cache / "hub/models--intfloat--multilingual-e5-small/snapshots"
    if kind != "missing":
        target = root / (
            "0" * 40
            if kind == "wrong-revision"
            else "614241f622f53c4eeff9890bdc4f31cfecc418b3"
        )
        target.mkdir(parents=True)
        (target / "config.json").write_text("CORRUPT_FIXTURE")
    monkeypatch.setenv("HF_HOME", str(cache))
    monkeypatch.setenv("HF_HUB_CACHE", str(cache / "hub"))
    p = make(owned, mode="e5")
    with pytest.raises(InferenceUnavailable, match="ML_INFERENCE_STARTUP"):
        p.warm()
    assert p.readiness()["state"] == "failed"
    p.close()
    assert all(s.child is None for s in p._slots)


@pytest.mark.parametrize("scenario", ["hang", "crash", "wrong-id", "late"])
def test_failed_request_never_replayed_recycles_then_next_request_succeeds(
    monkeypatch, owned, scenario
):
    p = make(owned, timeout_ms=150, max_restarts=1)
    children = fault(monkeypatch, p, scenario)
    p.warm()
    with pytest.raises(InferenceUnavailable):
        p.process(snapshot(), "sentiment")
    wait_ready(p)
    assert len(children) == 2 and children[0].poll() is not None
    assert p.process(snapshot(), "sentiment") == Processor().process(
        snapshot(), "sentiment"
    )
    assert p.readiness()["restarts"] == 1
    p.close()
    assert all(c.poll() is not None for c in children)


def test_idle_crash_is_detected_and_recycled(monkeypatch, owned):
    p = make(owned)
    p.warm()
    first = p._slots[0].child
    first.kill()
    first.wait(timeout=2)
    assert not p.readiness()["ready"]
    wait_ready(p)
    assert p._slots[0].child.pid != first.pid
    assert p.process(snapshot(), "sentiment") == Processor().process(
        snapshot(), "sentiment"
    )


def test_recycle_budget_stops_crash_loop(monkeypatch, owned):
    p = make(owned, max_restarts=1)
    children = fault(monkeypatch, p, "crash", recover=False)
    p.warm()
    for attempt in range(2):
        with pytest.raises(InferenceUnavailable):
            p.process(snapshot(), "sentiment")
        if attempt == 0:
            wait_ready(p)
    end = monotonic() + 3
    while p.readiness()["state"] != "failed":
        assert monotonic() < end
        sleep(0.01)
    assert len(children) == 2
    p.close()
    assert all(c.poll() is not None for c in children)


def test_no_queue_concurrent_saturation_and_health_stays_responsive(monkeypatch, owned):
    p = make(owned, timeout_ms=250, max_workers=2)
    children = fault(monkeypatch, p, "hang", recover=False)
    # Both initial children must use the fault fixture; no actual model is loaded.
    p.warm()

    async def exercise():
        tasks = [
            asyncio.create_task(p.aprocess(snapshot(), "sentiment")) for _ in range(8)
        ]
        await asyncio.sleep(0)
        endpoint = next(
            r.endpoint
            for r in create_app().routes
            if getattr(r, "path", None) == "/health/live"
        )
        assert await asyncio.wait_for(endpoint(), 0.1) == {
            "status": "UP",
            "service": "ml-service",
        }
        results = await asyncio.gather(*tasks, return_exceptions=True)
        assert sum(str(v) == "ML_INFERENCE_CAPACITY" for v in results) == 6
        assert sum(str(v) == "ML_INFERENCE_DEADLINE" for v in results) == 2
        await p.aclose()

    asyncio.run(exercise())
    assert p.readiness()["queued"] == 0
    assert all(c.poll() is not None for c in children)


def test_async_warm_repeated_warm_and_cancellation(monkeypatch, owned):
    p = make(owned, timeout_ms=10000)
    children = fault(monkeypatch, p, "hang")

    async def exercise():
        await p.awarm()
        await p.awarm()
        with pytest.raises(InferenceUnavailable, match="ML_INFERENCE_ASYNC_REQUIRED"):
            p.process(snapshot(), "sentiment")
        errors = []
        asyncio.get_running_loop().set_exception_handler(
            lambda _, context: errors.append(context)
        )
        task = asyncio.create_task(p.aprocess(snapshot(), "sentiment"))
        await asyncio.sleep(0.03)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        await p.aclose()
        await asyncio.sleep(0)
        assert errors == []

    asyncio.run(exercise())
    assert all(c.poll() is not None for c in children)


def test_parent_revocation_after_withheld_processing_withholds_settlement(
    monkeypatch, owned
):
    p = make(owned)
    p.warm()
    gate, admission = Gate(), Admission()
    store = WorkerStoreFixture(event(kind="review", purposes=["sentiment"]))
    arrived, release = Event(), Event()
    original = p.process

    def withheld(*args):
        arrived.set()
        assert release.wait(2)
        return original(*args)

    monkeypatch.setattr(p, "process", withheld)
    worker = Worker(
        store,
        gate=gate,
        authority=Authority(admission),
        sources=Sources({"text": "fixture", "language": "en"}, "PRIVATE_ML_APPROVED"),
        processor=p,
    )
    with ThreadPoolExecutor(max_workers=1) as pool:
        pending = pool.submit(worker.once, lease_ms=30000, retry_ms=100)
        assert arrived.wait(2)
        admission.enabled = False
        release.set()
        with pytest.raises(Unavailable):
            pending.result(timeout=3)
    assert store.finish_calls == [] and len(store.retries) == 1


def test_unwarmed_worker_does_not_claim_and_encode_has_no_fake_fallback(owned):
    p = make(owned)
    store = WorkerStoreFixture(event())
    claimed = []
    store.claim = lambda _: claimed.append(True)
    with pytest.raises(InferenceUnavailable, match="ML_INFERENCE_NOT_READY"):
        Worker(store, gate=Gate(), processor=p).once(lease_ms=30000, retry_ms=100)
    assert claimed == []
    p.warm()
    with pytest.raises(InferenceUnavailable):
        p.encode(["query: fixture"])  # default mode has no embedding model
    assert p.readiness()["ready"]
    for texts in [["unprefixed"], ["query: x\0"], [], ["query: x"] * 17]:
        with pytest.raises(InferenceUnavailable):
            p.encode(texts)


@pytest.mark.parametrize(
    "settings",
    [
        {"mode": "PRIVATE"},
        {"timeout_ms": 0},
        {"startup_timeout_ms": 0},
        {"max_workers": True},
        {"max_workers": 5},
        {"max_restarts": -1},
    ],
)
def test_invalid_configuration_is_sanitized(settings):
    with pytest.raises(InferenceUnavailable, match="^ML_INFERENCE_CONFIGURATION$"):
        PersistentProcessor(**settings)


def test_startup_cancel_kills_owned_child_and_never_becomes_ready(monkeypatch, owned):
    p = make(owned)
    children = fault(monkeypatch, p, "startup-hang")

    async def exercise():
        warming = asyncio.create_task(p.awarm())
        for _ in range(200):
            if children:
                break
            await asyncio.sleep(0.01)
        assert children and p.readiness()["state"] == "warming"
        warming.cancel()
        with pytest.raises(asyncio.CancelledError):
            await warming
        await p.aclose()

    asyncio.run(exercise())
    assert not p.readiness()["ready"]
    assert all(c.poll() is not None for c in children)


def test_settings_cannot_be_silently_changed_after_prewarm(owned):
    p = make(owned)
    for key, value in [
        ("mode", "e5"),
        ("timeout_ms", 30000),
        ("startup_timeout_ms", 60000),
    ]:
        with pytest.raises(AttributeError):
            setattr(p, key, value)
