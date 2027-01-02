"""Container-only real model smoke: synthetic text, no authority/quality acceptance."""

import subprocess
import sys
from textwrap import dedent


def main():
    if len(sys.argv) != 1:
        print("INVALID_ARGUMENT", file=sys.stderr)
        return 2
    try:
        import json
        import math
        import os
        import platform
        import resource
        import runpy
        import time
        from pathlib import Path

        sys.path.insert(0, "/app")
        from app.event_consumers.contracts import Snapshot, SourceKey, canonical
        from app.event_consumers.inference import (
            InferenceUnavailable,
            IsolatedProcessor,
        )

        assert os.getuid() == 10001
        attachment_state = runpy.run_path("/app/scripts/check-container-runtime.py")[
            "check_default_attachment_denial"
        ]()
        assert (
            os.environ["HF_HUB_OFFLINE"] == "1"
            and os.environ["TRANSFORMERS_OFFLINE"] == "1"
        )
        assert not os.access("/app", os.W_OK)
        try:
            Path("/app/forbidden-write").write_text("fixture")
        except OSError:
            pass
        else:
            raise AssertionError("ROOT_WRITABLE")
        manifest = json.loads(Path("/app/vector-model.json").read_text())
        assert manifest["model_revision"] == "614241f622f53c4eeff9890bdc4f31cfecc418b3"
        source = SourceKey(
            "user",
            "worker",
            "11111111-1111-4111-8111-111111111111",
            "22222222-2222-4222-8222-222222222222",
        )
        snapshot = Snapshot(
            source,
            1,
            "packaging-proof-only",
            "VISIBLE",
            canonical({"text": "Synthetic offline CPU model packaging check"}),
        )
        report = {
            "schema_version": 1,
            "uid": os.getuid(),
            "python": platform.python_version(),
            "machine": platform.machine(),
            **attachment_state,
            "cases": {},
        }

        def run_case(name, success):
            started = time.monotonic()
            processor = IsolatedProcessor(mode="e5", timeout_ms=30000, max_workers=1)
            try:
                try:
                    result = processor.process(snapshot, "embedding")
                except InferenceUnavailable as error:
                    if success:
                        raise RuntimeError("POSITIVE_MODEL_PROOF_FAILED") from None
                    report["cases"][name] = {
                        "status": "PASS",
                        "denied_code": str(error),
                        "elapsed_ms": round((time.monotonic() - started) * 1000, 3),
                    }
                else:
                    if not success:
                        raise RuntimeError("NEGATIVE_CACHE_ACCEPTED")
                    vector = json.loads(result.vector)
                    norm = math.sqrt(sum(x * x for x in vector))
                    assert (
                        len(vector) == 384
                        and all(math.isfinite(x) for x in vector)
                        and abs(norm - 1) < 1e-5
                    )
                    assert result.value["model_revision"] == manifest["model_revision"]
                    report["cases"][name] = {
                        "status": "PASS",
                        "elapsed_ms": round((time.monotonic() - started) * 1000, 3),
                        "dimensions": len(vector),
                        "norm": norm,
                        "prefix": "passage: ",
                    }
            finally:
                processor.close()

        run_case("isolated_pinned_cache", True)
        original = {key: os.environ[key] for key in ("HF_HOME", "HF_HUB_CACHE")}
        os.environ["HF_HOME"] = "/tmp/missing-model"
        os.environ["HF_HUB_CACHE"] = "/tmp/missing-model/hub"
        run_case("missing_cache", False)
        wrong = Path(
            "/tmp/wrong-model/hub/models--intfloat--multilingual-e5-small/snapshots"
        )
        wrong.mkdir(parents=True)
        (wrong / ("0" * 40)).symlink_to(
            Path(original["HF_HUB_CACHE"])
            / "models--intfloat--multilingual-e5-small/snapshots"
            / manifest["model_revision"],
            target_is_directory=True,
        )
        os.environ["HF_HOME"] = "/tmp/wrong-model"
        os.environ["HF_HUB_CACHE"] = "/tmp/wrong-model/hub"
        run_case("mismatched_revision_only", False)
        os.environ.update(original)
        code = dedent("""
        import json,runpy,types,math,torch,psycopg,psycopg_binary,numpy
        r=runpy.run_path('/app/scripts/benchmark-vector-latency.py')
        config,_=r['manifest'](); encoder,_=r['load_encoder'](config,types.SimpleNamespace(dry_run=False,threads=1,batch_size=2))
        rows=encoder.encode(['query: synthetic packaging check','passage: synthetic packaging check'])
        assert len(rows)==2 and all(len(row)==384 for row in rows)
        norms=[math.sqrt(sum(float(x)**2 for x in row)) for row in rows]
        assert all(abs(n-1)<1e-5 for n in norms)
        assert any(abs(float(a)-float(b))>1e-6 for a,b in zip(rows[0],rows[1]))
        assert torch.version.cuda is None and not torch.cuda.is_available()
        print(json.dumps({'status':'PASS','prefixes':['query: ','passage: '],'dimensions':384,'norms':norms,'torch':torch.__version__,'cuda':torch.version.cuda,'torch_threads':torch.get_num_threads(),'psycopg':psycopg.__version__,'numpy':numpy.__version__}))
        """)
        started = time.monotonic()
        query = subprocess.run(
            [sys.executable, "-B", "-c", code],
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
        if query.returncode != 0:
            raise RuntimeError("PREFIX_ABI_CHECK_FAILED")
        report["cases"]["bounded_query_passage_and_abi"] = json.loads(
            query.stdout.splitlines()[-1]
        )
        report["cases"]["bounded_query_passage_and_abi"]["elapsed_ms"] = round(
            (time.monotonic() - started) * 1000, 3
        )
        report["child_peak_rss_bytes"] = (
            resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss * 1024
        )
        print(json.dumps(report, sort_keys=True))
        return 0
    except (
        OSError,
        ValueError,
        RuntimeError,
        AssertionError,
        ImportError,
        AttributeError,
        LookupError,
        subprocess.SubprocessError,
    ):
        print("MODEL_PROOF_FAILED", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
