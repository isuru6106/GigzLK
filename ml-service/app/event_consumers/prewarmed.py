"""Explicitly warmed, isolated bounded workers. Readiness is not authorization."""

import asyncio
import json
import math
import os
import subprocess
import sys
from concurrent.futures import Future, InvalidStateError, ThreadPoolExecutor, wait
from concurrent.futures import TimeoutError as FutureTimeout
from dataclasses import asdict, dataclass, field
from pathlib import Path
from threading import Event, Lock
from time import monotonic
from uuid import uuid4

from .contracts import Snapshot
from .inference import _failure
from .inference_protocol import MAX_INPUT, MAX_OUTPUT, read_frame, write_frame
from .processing import Processed

REVISION = "614241f622f53c4eeff9890bdc4f31cfecc418b3"


@dataclass(frozen=True)
class _Settings:
    mode: str
    timeout_ms: int
    startup_timeout_ms: int
    max_restarts: int


@dataclass
class _Task:
    payload: dict
    end: float
    future: Future = field(default_factory=Future)
    stop: Event = field(default_factory=Event)


@dataclass
class _Slot:
    state: str = "unconfigured"
    child: object = None
    io: object = None
    pending_io: object = None
    task: object = None
    wake: Event = field(default_factory=Event)
    restarts: int = 0
    warmed_once: bool = False


def _finish(future, *, value=None, error=None):
    try:
        if error is None:
            future.set_result(value)
        else:
            future.set_exception(error)
    except InvalidStateError:
        # Caller deadline/startup failure may already have resolved this future.
        return


def _off_loop():
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return
    raise _failure("ML_INFERENCE_ASYNC_REQUIRED")


class PersistentProcessor:
    """No queue: one active request per warm child; no automatic request replay.

    Construction spawns nothing. The reviewed host must explicitly warm()/awarm()
    before attachment. Child startup/recovery has its own bounded deadline, outside
    request leases. Parent authorization/settlement always remains outside workers.
    """

    def __init__(
        self,
        *,
        mode="default",
        timeout_ms=1000,
        startup_timeout_ms=30000,
        max_workers=1,
        max_restarts=3,
    ):
        if (
            type(mode) is not str
            or mode not in {"default", "e5"}
            or any(
                type(v) is not int
                for v in (timeout_ms, startup_timeout_ms, max_workers, max_restarts)
            )
            or not 1 <= timeout_ms <= 30000
            or not 1 <= startup_timeout_ms <= 60000
            or not 1 <= max_workers <= 4
            or not 0 <= max_restarts <= 16
        ):
            raise _failure("ML_INFERENCE_CONFIGURATION")
        self._settings = _Settings(mode, timeout_ms, startup_timeout_ms, max_restarts)
        self._slots = [_Slot() for _ in range(max_workers)]
        self._lock, self._stop = Lock(), Event()
        self._closed = self._failed = self._quarantined = False
        self._start_future, self._start_end = None, None
        self._actors, self._pool = [], None

    @property
    def mode(self):
        return self._settings.mode

    @property
    def timeout_ms(self):
        return self._settings.timeout_ms

    @property
    def startup_timeout_ms(self):
        return self._settings.startup_timeout_ms

    @property
    def max_restarts(self):
        return self._settings.max_restarts

    def _launch(self):
        keep = {
            "SYSTEMROOT",
            "WINDIR",
            "PATH",
            "HOME",
            "USERPROFILE",
            "TEMP",
            "TMP",
            "HF_HOME",
            "HF_HUB_CACHE",
            "TORCH_HOME",
            "LD_LIBRARY_PATH",
        }
        env = {k: v for k, v in os.environ.items() if k in keep}
        env.update(
            HF_HUB_OFFLINE="1",
            TRANSFORMERS_OFFLINE="1",
            HF_HUB_DISABLE_TELEMETRY="1",
            PYTHONDONTWRITEBYTECODE="1",
            OMP_NUM_THREADS="1",
            MKL_NUM_THREADS="1",
            OPENBLAS_NUM_THREADS="1",
            CUDA_VISIBLE_DEVICES="",
            TOKENIZERS_PARALLELISM="false",
        )
        return subprocess.Popen(
            [sys.executable, "-B", "-m", "app.event_consumers.persistent_child"],
            cwd=Path(__file__).resolve().parents[2],
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            close_fds=True,
        )

    @staticmethod
    def _io(slot, payload):
        write_frame(slot.child.stdin, payload, MAX_INPUT)
        return read_frame(slot.child.stdout, MAX_OUTPUT)

    def _exchange(self, slot, payload, end, stop):
        if self._stop.is_set() or stop.is_set() or monotonic() >= end:
            raise _failure("ML_INFERENCE_DEADLINE")
        slot.pending_io = slot.io.submit(self._io, slot, payload)
        while True:
            if self._stop.is_set() or stop.is_set() or monotonic() >= end:
                raise _failure("ML_INFERENCE_DEADLINE")
            try:
                value = slot.pending_io.result(
                    timeout=min(0.02, max(0.001, end - monotonic()))
                )
                if self._stop.is_set() or stop.is_set() or monotonic() >= end:
                    raise _failure("ML_INFERENCE_DEADLINE")
                if type(value) is not dict or value.get("id") != payload["id"]:
                    raise _failure()
                slot.pending_io = None
                return value
            except FutureTimeout:
                continue

    def _dispose(self, slot):
        child = slot.child
        if child is None:
            return True
        try:
            if child.poll() is None:
                child.kill()
            child.wait(timeout=0.25)
            if slot.pending_io is not None:
                try:
                    slot.pending_io.result(timeout=0.25)
                except FutureTimeout:
                    raise
                except (EOFError, OSError, ValueError, RuntimeError, TypeError):
                    pass
            for pipe in (child.stdin, child.stdout):
                if pipe is not None:
                    pipe.close()
            if slot.io is not None:
                slot.io.shutdown(wait=True, cancel_futures=False)
            slot.child = slot.pending_io = slot.io = None
            return True
        except (
            OSError,
            ValueError,
            RuntimeError,
            AttributeError,
            FutureTimeout,
            subprocess.SubprocessError,
        ):
            # Keep exact handles; never return uncertain cleanup to admission.
            with self._lock:
                self._quarantined = True
                slot.state = "failed"
            return False

    def _boot(self, slot, end):
        with self._lock:
            slot.state = "warming"
        slot.child = self._launch()
        slot.io = ThreadPoolExecutor(max_workers=1, thread_name_prefix="ml-private-io")
        hello = {"id": uuid4().hex, "op": "warm", "mode": self.mode}
        ready = self._exchange(slot, hello, end, self._stop)
        if (
            set(ready) != {"id", "state", "model_revision"}
            or ready["state"] != "ready"
            or ready["model_revision"] != (REVISION if self.mode == "e5" else None)
        ):
            raise _failure()
        with self._lock:
            slot.state, slot.warmed_once = "ready", True
            all_ready = all(s.warmed_once for s in self._slots)
        if all_ready:
            _finish(self._start_future)

    def _recover(self, slot):
        with self._lock:
            slot.state = "degraded"
        if not self._dispose(slot) or self._stop.is_set():
            return False
        with self._lock:
            if slot.restarts >= self.max_restarts:
                slot.state = "failed"
                return False
            slot.restarts += 1
        try:
            self._boot(slot, monotonic() + self.startup_timeout_ms / 1000)
            return True
        except Exception:  # noqa: BLE001 - fixed failure; no private provider diagnostics
            self._dispose(slot)
            with self._lock:
                slot.state = "failed"
            return False

    @staticmethod
    def _decoded(reply, payload):
        if reply.get("state") == "denied" and set(reply) == {"id", "state"}:
            return None
        if payload["op"] == "encode":
            if set(reply) != {"id", "state", "vectors"} or reply["state"] != "vectors":
                raise _failure()
            rows = reply["vectors"]
            if (
                type(rows) is not list
                or len(rows) != len(payload["texts"])
                or any(
                    type(row) is not list
                    or len(row) != 384
                    or any(
                        type(v) not in {int, float} or not math.isfinite(v) for v in row
                    )
                    or abs(math.sqrt(sum(v * v for v in row)) - 1) > 1e-4
                    for row in rows
                )
            ):
                raise _failure()
            return rows
        if (
            set(reply) != {"id", "state", "result_json", "vector"}
            or reply["state"] != "result"
            or type(reply["result_json"]) is not str
            or (reply["vector"] is not None and type(reply["vector"]) is not str)
        ):
            raise _failure()
        result = Processed(json.loads(reply["result_json"]), reply["vector"])
        if result.result_json != reply["result_json"]:
            raise _failure()
        return result

    def _actor(self, slot):
        try:
            self._boot(slot, self._start_end)
        except Exception:  # noqa: BLE001 - startup errors are fixed, not returned/logged
            with self._lock:
                self._failed = True
                slot.state = "failed"
            self._stop.set()
            _finish(self._start_future, error=_failure("ML_INFERENCE_STARTUP"))
        try:
            while not self._stop.is_set():
                with self._lock:
                    task = slot.task
                if task is None:
                    if (
                        slot.child is None or slot.child.poll() is not None
                    ) and not self._recover(slot):
                        break
                    slot.wake.wait(0.02)
                    slot.wake.clear()
                    continue
                failed, result = False, None
                try:
                    reply = self._exchange(slot, task.payload, task.end, task.stop)
                    result = self._decoded(reply, task.payload)
                    if (
                        task.stop.is_set()
                        or self._stop.is_set()
                        or monotonic() >= task.end
                    ):
                        raise _failure("ML_INFERENCE_DEADLINE")
                except Exception as error:  # noqa: BLE001 - private IPC/model exceptions never escape
                    failed = True
                    with self._lock:
                        slot.state = "degraded"
                    code = (
                        "ML_INFERENCE_DEADLINE"
                        if task.stop.is_set() or monotonic() >= task.end
                        else "ML_INFERENCE_UNAVAILABLE"
                    )
                    _finish(task.future, error=_failure(code))
                    del error
                if not failed:
                    with self._lock:
                        slot.task, slot.state = None, "ready"
                    _finish(
                        task.future,
                        value=result,
                        error=_failure() if result is None else None,
                    )
                else:
                    with self._lock:
                        slot.task = None
                    task.payload = {}
                    task = result = reply = None
                    if not self._recover(slot):
                        break
                task = result = reply = None
        finally:
            with self._lock:
                pending = slot.task
                slot.task = None
            if pending is not None:
                _finish(pending.future, error=_failure())
            self._dispose(slot)
            with self._lock:
                slot.state = "closed" if self._closed else "failed"

    def _begin(self):
        with self._lock:
            if self._closed or self._failed or self._quarantined:
                raise _failure()
            if self._start_future is None:
                self._start_future = Future()
                self._start_end = monotonic() + self.startup_timeout_ms / 1000
                try:
                    self._pool = ThreadPoolExecutor(
                        max_workers=len(self._slots),
                        thread_name_prefix="ml-warm-supervisor",
                    )
                    for slot in self._slots:
                        slot.state = "warming"
                        self._actors.append(self._pool.submit(self._actor, slot))
                except (RuntimeError, OSError):
                    self._failed = True
                    self._stop.set()
                    _finish(self._start_future, error=_failure("ML_INFERENCE_STARTUP"))
                    raise _failure("ML_INFERENCE_STARTUP") from None
        return self._start_future, self._start_end

    def _abort_start(self):
        with self._lock:
            self._failed = True
        self._stop.set()
        _finish(self._start_future, error=_failure("ML_INFERENCE_STARTUP"))

    def warm(self):
        _off_loop()
        future, end = self._begin()
        try:
            future.result(timeout=max(0, end - monotonic()))
        except FutureTimeout:
            self._abort_start()
            raise _failure("ML_INFERENCE_STARTUP") from None
        self.assert_ready()

    async def awarm(self):
        future, end = self._begin()
        if future.done():
            future.result()
            self.assert_ready()
            return
        wrapped = asyncio.wrap_future(future)
        wrapped.add_done_callback(lambda f: None if f.cancelled() else f.exception())
        try:
            await asyncio.wait_for(asyncio.shield(wrapped), max(0, end - monotonic()))
        except TimeoutError:
            self._abort_start()
            raise _failure("ML_INFERENCE_STARTUP") from None
        except asyncio.CancelledError:
            self._abort_start()
            raise
        self.assert_ready()

    def readiness(self):
        with self._lock:
            for slot in self._slots:
                if slot.state in {"ready", "busy"} and (
                    slot.child is None
                    or slot.child.poll() is not None
                    or (
                        slot.task is not None
                        and (slot.task.stop.is_set() or monotonic() >= slot.task.end)
                    )
                ):
                    slot.state = "degraded"
                    slot.wake.set()
            states = [s.state for s in self._slots]
            ready = not (self._closed or self._failed or self._quarantined) and all(
                s in {"ready", "busy"} for s in states
            )
            state = (
                "closed"
                if self._closed
                else "failed"
                if self._failed
                or self._quarantined
                or all(s == "failed" for s in states)
                else "ready"
                if ready
                else "unconfigured"
                if self._start_future is None
                else "warming"
                if all(s == "warming" for s in states)
                else "degraded"
            )
            return {
                "state": state,
                "ready": ready,
                "mode": self.mode,
                "capacity": len(states),
                "available": sum(s == "ready" for s in states) if ready else 0,
                "restarts": sum(s.restarts for s in self._slots),
                "queued": 0,
            }

    def assert_ready(self, *, require_capacity=False):
        state = self.readiness()
        if not state["ready"]:
            raise _failure("ML_INFERENCE_NOT_READY")
        if require_capacity and not state["available"]:
            raise _failure("ML_INFERENCE_CAPACITY")

    def _submit(self, payload):
        end = monotonic() + self.timeout_ms / 1000
        payload = {"id": uuid4().hex, **payload}
        if len(json.dumps(payload, allow_nan=False).encode()) > MAX_INPUT:
            raise _failure()
        with self._lock:
            if (
                self._closed
                or self._failed
                or self._quarantined
                or not all(s.state in {"ready", "busy"} for s in self._slots)
            ):
                raise _failure("ML_INFERENCE_NOT_READY")
            slot = next((s for s in self._slots if s.state == "ready"), None)
            if slot is None:
                raise _failure("ML_INFERENCE_CAPACITY")
            if slot.child.poll() is not None:
                slot.state = "degraded"
                slot.wake.set()
                raise _failure()
            task = _Task(payload, end)
            slot.state, slot.task = "busy", task
            slot.wake.set()
        return task

    @staticmethod
    def _process_input(snapshot, purpose):
        if (
            type(snapshot) is not Snapshot
            or type(purpose) is not str
            or purpose
            not in {
                "embedding",
                "sentiment",
                "risk",
                "job_quality",
                "review_risk",
                "fair_pay",
            }
        ):
            raise _failure()
        return {"op": "process", "snapshot": asdict(snapshot), "purpose": purpose}

    @staticmethod
    def _encode_input(texts):
        if (
            type(texts) is not list
            or not 1 <= len(texts) <= 16
            or any(
                type(t) is not str
                or not t.startswith(("query: ", "passage: "))
                or not 1 <= len(t) <= 10000
                or "\0" in t
                for t in texts
            )
            or sum(len(t.encode()) for t in texts) > 131072
        ):
            raise _failure()
        return {"op": "encode", "texts": list(texts)}

    def _cancel(self, task):
        task.stop.set()
        with self._lock:
            for slot in self._slots:
                if slot.task is task:
                    slot.state = "degraded"
                    slot.wake.set()

    def _wait(self, payload):
        _off_loop()
        task = self._submit(payload)
        try:
            result = task.future.result(timeout=max(0, task.end - monotonic()))
            if task.stop.is_set() or self._stop.is_set() or monotonic() >= task.end:
                raise _failure("ML_INFERENCE_DEADLINE")
            return result
        except FutureTimeout:
            self._cancel(task)
            raise _failure("ML_INFERENCE_DEADLINE") from None

    async def _await(self, payload):
        task = self._submit(payload)
        wrapped = asyncio.wrap_future(task.future)
        wrapped.add_done_callback(lambda f: None if f.cancelled() else f.exception())
        try:
            result = await asyncio.wait_for(
                asyncio.shield(wrapped), max(0, task.end - monotonic())
            )
            if task.stop.is_set() or self._stop.is_set() or monotonic() >= task.end:
                raise _failure("ML_INFERENCE_DEADLINE")
            return result
        except TimeoutError:
            self._cancel(task)
            raise _failure("ML_INFERENCE_DEADLINE") from None
        except asyncio.CancelledError:
            self._cancel(task)
            raise

    def process(self, snapshot, purpose):
        return self._wait(self._process_input(snapshot, purpose))

    async def aprocess(self, snapshot, purpose):
        return await self._await(self._process_input(snapshot, purpose))

    def encode(self, texts):
        return self._wait(self._encode_input(texts))

    async def aencode(self, texts):
        return await self._await(self._encode_input(texts))

    def close(self):
        with self._lock:
            self._closed = True
            self._stop.set()
            for slot in self._slots:
                if slot.task is not None:
                    slot.task.stop.set()
                slot.wake.set()
        _, pending = wait(self._actors, timeout=1)
        if self._pool is not None:
            self._pool.shutdown(wait=False, cancel_futures=False)
        clean = not pending
        if not pending:
            for slot in self._slots:
                disposed = self._dispose(slot)
                clean = disposed and clean
        if pending or not clean:
            raise _failure("ML_INFERENCE_CLEANUP")

    async def aclose(self):
        await asyncio.to_thread(self.close)
