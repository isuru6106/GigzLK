"""Bounded, disposable inference processes; no authority, DB or broker in children."""

import asyncio
import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor, wait
from concurrent.futures import TimeoutError as FutureTimeout
from pathlib import Path
from threading import BoundedSemaphore, Event, Lock
from time import monotonic

from .contracts import Unavailable
from .processing import Processed

MAX_REPLY = 262144


class InferenceUnavailable(Unavailable):
    """Fixed public reason only; never attach provider output or exception causes."""


def _failure(code="ML_INFERENCE_UNAVAILABLE"):
    return InferenceUnavailable(code)


class IsolatedProcessor:
    """One fresh CPU child per request, no unbounded queue or model download.

    process() is for synchronous worker threads only. Async hosts MUST await
    aprocess(); synchronous invocation from an event loop is rejected immediately.
    Slots are retained through launch/kill/reap, including cancelled callers.
    """

    def __init__(self, *, mode="default", timeout_ms=1000, max_workers=1):
        if (type(mode) is not str or mode not in {"default", "e5"} or type(timeout_ms) is not int
                or not 1 <= timeout_ms <= 30000 or type(max_workers) is not int
                or not 1 <= max_workers <= 8):
            raise _failure("ML_INFERENCE_CONFIGURATION")
        self.mode, self.timeout_ms = mode, timeout_ms
        self._slots = BoundedSemaphore(max_workers)
        self._lock, self._jobs = Lock(), {}
        self._unreaped = []
        self._closed, self._quarantined = False, False
        self._pool = ThreadPoolExecutor(max_workers=max_workers,
                                        thread_name_prefix="ml-inference-supervisor")

    def _launch(self):
        # Configuration/factory names never come from event payloads. No tokens,
        # broker/DB configuration or inherited Python injection in the child env.
        keep = {"SYSTEMROOT", "WINDIR", "PATH", "HOME", "USERPROFILE", "TEMP", "TMP",
                "HF_HOME", "HF_HUB_CACHE", "TORCH_HOME", "LD_LIBRARY_PATH"}
        env = {k: v for k, v in os.environ.items() if k in keep}
        env.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1",
                   HF_HUB_DISABLE_TELEMETRY="1", PYTHONDONTWRITEBYTECODE="1",
                   OMP_NUM_THREADS="1", MKL_NUM_THREADS="1", CUDA_VISIBLE_DEVICES="",
                   TOKENIZERS_PARALLELISM="false")
        return subprocess.Popen(
            [sys.executable, "-B", "-m", "app.event_consumers.inference_child"],
            cwd=Path(__file__).resolve().parents[2], env=env,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            close_fds=True,
        )

    def _submit(self, snapshot, purpose):
        from dataclasses import asdict

        from .contracts import Snapshot

        if type(snapshot) is not Snapshot or type(purpose) is not str or purpose not in {
            "embedding", "sentiment", "risk", "job_quality", "review_risk", "fair_pay"
        }:
            raise _failure()
        # Payload cannot select code, paths, providers or execution settings.
        payload = json.dumps({"mode": self.mode, "snapshot": asdict(snapshot),
                              "purpose": purpose}, allow_nan=False).encode()
        if len(payload) > 800000:
            raise _failure()
        end, stop = monotonic() + self.timeout_ms / 1000, Event()
        with self._lock:
            if self._closed or self._quarantined:
                raise _failure()
            if not self._slots.acquire(blocking=False):
                raise _failure("ML_INFERENCE_CAPACITY")
            try:
                future = self._pool.submit(self._run, payload, end, stop)
            except RuntimeError:
                self._slots.release()
                raise _failure() from None
            self._jobs[stop] = future
        return future, stop, end

    def _run(self, payload, end, stop):
        child, reaped = None, True
        try:
            if stop.is_set() or monotonic() >= end:
                raise _failure("ML_INFERENCE_DEADLINE")
            child = self._launch()
            reaped = False
            first = True
            while True:
                if stop.is_set() or monotonic() >= end:
                    raise _failure("ML_INFERENCE_DEADLINE")
                try:
                    reply, _ = child.communicate(
                        payload if first else None, timeout=min(0.02, end - monotonic()))
                    reaped = child.returncode is not None
                    break
                except subprocess.TimeoutExpired:
                    first = False
            if stop.is_set() or monotonic() >= end:
                raise _failure("ML_INFERENCE_DEADLINE")
            if child.returncode != 0 or len(reply) > MAX_REPLY:
                raise _failure()
            result = json.loads(reply)
            if (type(result) is not dict or set(result) != {"result_json", "vector"}
                    or type(result["result_json"]) is not str
                    or (result["vector"] is not None and type(result["vector"]) is not str)):
                raise _failure()
            value = json.loads(result["result_json"])
            processed = Processed(value, result["vector"])
            if processed.result_json != result["result_json"] or monotonic() >= end:
                raise _failure()
            return processed
        except InferenceUnavailable:
            raise
        except (OSError, ValueError, TypeError, RuntimeError, subprocess.SubprocessError):
            raise _failure() from None
        finally:
            if child is not None:
                try:
                    if child.poll() is None:
                        child.kill()
                    child.communicate(timeout=0.25)
                    reaped = child.poll() is not None
                except (OSError, ValueError, subprocess.SubprocessError):
                    reaped = False
                finally:
                    if reaped:
                        try:
                            for pipe in (child.stdin, child.stdout):
                                if pipe is not None:
                                    pipe.close()
                        except (OSError, ValueError):
                            reaped = False
            with self._lock:
                if not reaped:
                    # OS cleanup failure is NOT reclaimed capacity. Quarantine;
                    # operator recovery required, never grow a replacement pool.
                    self._quarantined = True
                    self._unreaped.append(child)
                else:
                    self._slots.release()
                self._jobs.pop(stop, None)

    def process(self, snapshot, purpose):
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            pass
        else:
            raise _failure("ML_INFERENCE_ASYNC_REQUIRED")
        future, stop, end = self._submit(snapshot, purpose)
        try:
            result = future.result(timeout=max(0, end - monotonic()))
            if stop.is_set() or monotonic() >= end:
                raise _failure("ML_INFERENCE_DEADLINE")
            return result
        except FutureTimeout:
            stop.set()
            raise _failure("ML_INFERENCE_DEADLINE") from None

    async def aprocess(self, snapshot, purpose):
        future, stop, end = self._submit(snapshot, purpose)
        wrapped = asyncio.wrap_future(future)
        # Consume late errors after timeout/cancellation; shield retains ownership
        # until the supervisor kills/reaps, not merely until the caller leaves.
        wrapped.add_done_callback(lambda f: None if f.cancelled() else f.exception())
        try:
            result = await asyncio.wait_for(asyncio.shield(wrapped), max(0, end - monotonic()))
            if stop.is_set() or monotonic() >= end:
                raise _failure("ML_INFERENCE_DEADLINE")
            return result
        except TimeoutError:
            stop.set()
            raise _failure("ML_INFERENCE_DEADLINE") from None
        except asyncio.CancelledError:
            stop.set()
            raise

    def close(self):
        with self._lock:
            self._closed = True
            jobs = list(self._jobs.items())
            for stop, _ in jobs:
                stop.set()
        _, pending = wait([future for _, future in jobs], timeout=1)
        self._pool.shutdown(wait=False, cancel_futures=False)
        # Keep exact handles when OS cleanup fails; never return unknown state
        # to capacity. close() can be retried; quarantine never grants new work.
        with self._lock:
            orphans = list(self._unreaped)
        for child in orphans:
            try:
                if child.poll() is None:
                    child.kill()
                child.communicate(timeout=0.25)
                if child.poll() is not None:
                    for pipe in (child.stdin, child.stdout):
                        if pipe is not None:
                            pipe.close()
                    with self._lock:
                        self._unreaped.remove(child)
            except (OSError, ValueError, subprocess.SubprocessError):
                self._quarantined = True
        if pending or self._unreaped:
            raise _failure("ML_INFERENCE_CLEANUP")

    async def aclose(self):
        await asyncio.to_thread(self.close)
