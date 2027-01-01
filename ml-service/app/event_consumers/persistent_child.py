"""Private persistent CPU model process. No authority, DB, broker or settlement."""

import os
import sys

from .inference_protocol import MAX_INPUT, MAX_OUTPUT, read_frame, write_frame


def handle(processor, encoder, request):
    from .contracts import Snapshot, SourceKey

    if type(request) is not dict or not isinstance(request.get("id"), str):
        raise ValueError()
    if request.get("op") == "process":
        if set(request) != {"id", "op", "snapshot", "purpose"}:
            raise ValueError()
        fields = dict(request["snapshot"])
        source = SourceKey(**fields.pop("source"))
        result = processor.process(
            Snapshot(source=source, **fields), request["purpose"]
        )
        return {
            "id": request["id"],
            "state": "result",
            "result_json": result.result_json,
            "vector": result.vector,
        }
    if request.get("op") == "encode":
        if set(request) != {"id", "op", "texts"} or encoder is None:
            raise ValueError()
        texts = request["texts"]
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
            raise ValueError()
        # Identical pinned-prefix/normalization policy to the existing benchmark.
        rows = encoder.model.encode(
            texts,
            prompt="",
            normalize_embeddings=True,
            convert_to_numpy=True,
            show_progress_bar=False,
            batch_size=min(8, len(texts)),
        )
        return {"id": request["id"], "state": "vectors", "vectors": rows.tolist()}
    raise ValueError()


def main():
    protocol = os.fdopen(os.dup(sys.stdout.fileno()), "wb")
    null = os.open(os.devnull, os.O_WRONLY)
    os.dup2(null, sys.stdout.fileno())
    os.dup2(null, sys.stderr.fileno())
    os.close(null)
    try:
        from .processing import E5Encoder, Processor

        hello = read_frame(sys.stdin.buffer, MAX_INPUT)
        if (
            type(hello) is not dict
            or set(hello) != {"op", "mode", "id"}
            or hello["op"] != "warm"
            or hello["mode"] not in {"default", "e5"}
            or not isinstance(hello["id"], str)
        ):
            return 1
        encoder = E5Encoder() if hello["mode"] == "e5" else None
        if encoder is not None:
            # Re-check the fixed, reviewed public asset hashes inside each new
            # worker before imports/load. Never inspect an HF credential file.
            import runpy
            from pathlib import Path

            root = Path(__file__).resolve().parents[2]
            cache = Path(os.environ.get("HF_HOME", Path.home() / ".cache/huggingface"))
            hub = Path(os.environ.get("HF_HUB_CACHE", cache / "hub"))
            if hub.resolve() != (cache / "hub").resolve():
                return 1
            verifier = runpy.run_path(str(root / "scripts/verify-offline-artifacts.py"))
            verifier["verify_model"](
                cache, root / "evaluation/evidence/e5-cache-assets-v1.json"
            )
            # Load and validate once, before ready. No user payload is needed.
            encoder.encode("Synthetic offline model readiness probe")
        processor = Processor(encoder)
        write_frame(
            protocol,
            {
                "id": hello["id"],
                "state": "ready",
                "model_revision": encoder.manifest["model_revision"]
                if encoder
                else None,
            },
            MAX_OUTPUT,
        )
        hello = None
        while True:
            try:
                request = read_frame(sys.stdin.buffer, MAX_INPUT)
            except EOFError:
                return 0
            ident = request.get("id") if isinstance(request, dict) else None
            try:
                response = handle(processor, encoder, request)
                write_frame(protocol, response, MAX_OUTPUT)
            except Exception:  # noqa: BLE001 - no provider exception crosses private IPC
                write_frame(protocol, {"id": ident, "state": "denied"}, MAX_OUTPUT)
            finally:
                # Retain model only, not prior snapshots/results or grants.
                request = response = ident = None
    finally:
        protocol.close()


if __name__ == "__main__":
    sys.exit(main())
