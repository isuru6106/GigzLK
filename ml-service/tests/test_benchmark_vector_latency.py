"""Offline benchmark contracts: no weights, network or accepting providers."""

import builtins
import importlib.util
import json
import math
from pathlib import Path

import pytest


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/benchmark-vector-latency.py"
SPEC = importlib.util.spec_from_file_location("benchmark_vector_latency", SCRIPT)
benchmark = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(benchmark)


def test_percentiles_interpolate_and_handle_singletons():
    assert benchmark.percentile([30, 0, 20, 10], 0.5) == 15
    assert benchmark.percentile([0, 10, 20, 30], 0.95) == pytest.approx(28.5)
    assert benchmark.percentile([0, 10, 20, 30], 0.99) == pytest.approx(29.7)
    assert benchmark.percentile([4], 0.99) == 4
    assert benchmark.summarize([4]) == {
        "samples": 1, "min_ms": 4, "max_ms": 4,
        "p50_ms": 4, "p95_ms": 4, "p99_ms": 4,
    }


@pytest.mark.parametrize("values,q", [([], .5), ([1], -1), ([1], 2),
                                      ([float("nan")], .5), ([-1], .5)])
def test_invalid_percentiles(values, q):
    with pytest.raises(ValueError):
        benchmark.percentile(values, q)


@pytest.mark.parametrize("argv", [
    ["--iterations", "0"], ["--iterations", "1.5"], ["--warmup", "-1"],
    ["--batch-size", "65"], ["--threads", "0"], ["--seed", "-1"],
    ["--score-sizes", "0"], ["--score-sizes", "10001"],
    ["--score-sizes", "100,100"], ["--score-sizes", "x"], ["--unknown"],
])
def test_invalid_cli_arguments(argv):
    with pytest.raises(SystemExit) as error:
        benchmark.arguments(argv)
    assert error.value.code == 2


def test_synthetic_vectors_are_deterministic_normalized_and_prefixed():
    encoder = benchmark.SyntheticEncoder()
    texts = ["query: sample", "passage: sample"]
    rows = encoder.encode(texts)
    assert rows == encoder.encode(texts)
    assert rows[0] != rows[1]
    assert all(len(row) == 384 for row in rows)
    assert all(math.sqrt(sum(v * v for v in row)) == pytest.approx(1) for row in rows)


def test_dry_run_loader_never_imports_model_libraries(monkeypatch):
    original = builtins.__import__

    def guarded(name, *args, **kwargs):
        if name.split(".")[0] in {"torch", "sentence_transformers", "numpy"}:
            raise AssertionError("Dry-run attempted optional model import")
        return original(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", guarded)
    config, _ = benchmark.manifest()
    encoder, threads = benchmark.load_encoder(config, benchmark.arguments(["--dry-run"]))
    assert len(encoder.encode(["query: fixture"])[0]) == 384
    assert threads is None


def fixture_run():
    args = benchmark.arguments(["--dry-run", "--iterations", "2", "--warmup", "1",
                                "--batch-size", "2", "--score-sizes", "3"])
    tick = iter(range(0, 100_000_000, 1_000_000))
    seen = []

    class Encoder(benchmark.SyntheticEncoder):
        def encode(self, texts):
            seen.extend(texts)
            return super().encode(texts)

    report = benchmark.run(args, loader=lambda *_: (Encoder(), None),
                           clock=lambda: next(tick),
                           rss=lambda: {"source": "unavailable", "bytes": None})
    return report, seen


def test_report_schema_json_and_mocked_measurements_are_reproducible():
    report, texts = fixture_run()
    again, _ = fixture_run()
    assert report == again
    assert json.loads(json.dumps(report, allow_nan=False)) == report
    assert report["schema_version"] == 1
    assert report["mode"] == "synthetic_encoder_only"
    assert report["model"]["dimensions"] == 384
    assert len(report["model_config_sha256"]) == 64
    assert report["cold_initialization_ms"] == 1
    for metric in report["warm"].values():
        assert metric["samples"] == 2
        assert metric["p99_ms"] == 1
    assert report["scoring"][0]["rows"] == 3
    assert report["memory"]["delta_bytes"] is None
    assert all(t.startswith(("query: ", "passage: ")) for t in texts)
    assert report["environment"]["torch_num_threads"] is None


def test_dry_run_cli_uses_no_model_loader_and_output_is_exclusive(tmp_path, monkeypatch, capsys):
    report, _ = fixture_run()
    monkeypatch.setattr(benchmark, "run", lambda args: report)
    output = tmp_path / "report.json"
    assert benchmark.main(["--dry-run", "--output", str(output)]) == 0
    captured = capsys.readouterr()
    assert json.loads(captured.out) == json.loads(output.read_text())
    assert "Not production SLOs" in captured.err
    original = output.read_bytes()
    assert benchmark.main(["--dry-run", "--output", str(output)]) == 1
    assert output.read_bytes() == original
    assert "BENCHMARK_UNAVAILABLE" in capsys.readouterr().err


def test_provider_failure_does_not_expose_raw_error(monkeypatch, capsys):
    def fail(_args):
        raise RuntimeError("private-cache-path token=secret")
    monkeypatch.setattr(benchmark, "run", fail)
    assert benchmark.main(["--dry-run"]) == 1
    captured = capsys.readouterr()
    assert captured.out == ""
    assert "secret" not in captured.err
    assert "private-cache-path" not in captured.err
