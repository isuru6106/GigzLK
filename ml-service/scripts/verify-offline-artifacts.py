"""Offline artifact integrity only; no downloads, imports of wheels, or authority."""

import argparse
import hashlib
import json
import re
import runpy
import sys
import zipfile
from email.parser import BytesParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
REVISION = "614241f622f53c4eeff9890bdc4f31cfecc418b3"
MODEL = "intfloat/multilingual-e5-small"
ASSETS = {
    "config.json",
    "model.safetensors",
    "modules.json",
    "sentencepiece.bpe.model",
    "sentence_bert_config.json",
    "special_tokens_map.json",
    "tokenizer.json",
    "tokenizer_config.json",
    "1_Pooling/config.json",
}


def read_json(path):
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise ValueError()
            result[key] = value
        return result

    with path.open("rb") as stream:
        raw = stream.read(262145)
    if len(raw) > 262144:
        raise ValueError()
    return json.loads(raw, object_pairs_hook=pairs)


def sha(path, algorithm="sha256", prefix=b""):
    digest = hashlib.new(algorithm)
    digest.update(prefix)
    with path.open("rb") as stream:
        while chunk := stream.read(1048576):
            digest.update(chunk)
    return digest.hexdigest()


def exact(value, keys):
    if type(value) is not dict or set(value) != set(keys):
        raise ValueError()


def verify_wheels(directory, lock, manifest):
    m = read_json(manifest)
    exact(
        m,
        (
            "schema_version",
            "platform",
            "python",
            "abi",
            "wheel_count",
            "total_bytes",
            "lock_sha256",
            "upstream_hashes_verified",
            "wheels",
        ),
    )
    if (
        m["schema_version"] != 1
        or m["platform"] != "linux/amd64"
        or m["python"] != "3.13.18"
        or m["abi"] != "cp313"
        or m["upstream_hashes_verified"] is not True
        or type(m["wheels"]) is not list
        or not 1 <= len(m["wheels"]) <= 256
    ):
        raise ValueError()
    policy = runpy.run_path(str(ROOT / "scripts/validate-cpu-wheelhouse.py"))
    with lock.open("rb") as stream:
        raw = stream.read(262145)
    if len(raw) > 262144 or hashlib.sha256(raw).hexdigest() != m["lock_sha256"]:
        raise ValueError()
    versions = policy["validate_lock"](raw.decode("utf-8"))
    filenames, packages, total, canonical_lines = set(), set(), 0, []
    for row in m["wheels"]:
        exact(row, ("filename", "name", "version", "sha256", "bytes", "source_url"))
        name, filename = row["name"], row["filename"]
        if (
            type(filename) is not str
            or not re.fullmatch(r"[A-Za-z0-9_.+%-]+\.whl", filename)
            or filename in filenames
            or name in packages
            or policy["forbidden"](name)
            or type(row["bytes"]) is not int
            or not 1 <= row["bytes"] <= 2500000000
            or versions.get(name) != row["version"]
            or not re.fullmatch(r"[a-f0-9]{64}", row["sha256"])
        ):
            raise ValueError()
        url = urlsplit(row["source_url"])
        hosts = (
            {"download.pytorch.org", "download-r2.pytorch.org"}
            if name == "torch"
            else {"files.pythonhosted.org"}
        )
        if (
            url.scheme != "https"
            or url.hostname not in hosts
            or url.username
            or url.password
            or url.query
            or unquote(url.path.rsplit("/", 1)[-1]) != filename
        ):
            raise ValueError()
        if url.fragment != ("sha256=" + row["sha256"] if name == "torch" else ""):
            raise ValueError()
        p = directory / filename
        if (
            p.is_symlink()
            or p.resolve().parent != directory.resolve()
            or p.stat().st_size != row["bytes"]
        ):
            raise ValueError()
        if (
            sha(p) != row["sha256"]
            or ("--hash=sha256:" + row["sha256"]) not in raw.decode()
        ):
            raise ValueError()
        # Never extract or execute a wheel. Ignore vendored nested dist-info.
        with zipfile.ZipFile(p) as archive:
            infos = [
                i
                for i in archive.infolist()
                if i.filename.count("/") == 1
                and i.filename.endswith(".dist-info/METADATA")
            ]
            if len(infos) != 1 or infos[0].file_size > 262144:
                raise ValueError()
            metadata = BytesParser().parsebytes(archive.read(infos[0]))
            normalized = re.sub(r"[-_.]+", "-", metadata["Name"].lower())
            if normalized != name or metadata["Version"] != row["version"]:
                raise ValueError()
        filenames.add(filename)
        packages.add(name)
        total += row["bytes"]
        canonical_lines.append(
            f"{name}=={row['version']} --hash=sha256:{row['sha256']}\n"
        )
    if (
        packages != set(versions)
        or m["wheel_count"] != len(filenames)
        or m["total_bytes"] != total
        or "".join(
            sorted(canonical_lines, key=lambda line: line.split("==")[0])
        ).encode()
        != raw
        or {p.name for p in directory.iterdir()}
        != filenames | {"requirements-cpu.lock"}
    ):
        raise ValueError()
    return {
        "wheel_count": len(filenames),
        "wheel_bytes": total,
        "lock_sha256": m["lock_sha256"],
    }


def verify_model(cache, manifest):
    m = read_json(manifest)
    exact(m, ("schema_version", "model", "revision", "source", "assets"))
    if (
        m["schema_version"] != 1
        or m["model"] != MODEL
        or m["revision"] != REVISION
        or m["source"]
        != f"https://huggingface.co/api/models/{MODEL}/revision/{REVISION}?blobs=true"
        or type(m["assets"]) is not list
        or len(m["assets"]) != len(ASSETS)
    ):
        raise ValueError()
    snapshot = (
        cache / "hub/models--intfloat--multilingual-e5-small/snapshots" / REVISION
    )
    names, total = set(), 0
    for row in m["assets"]:
        exact(
            row, ("path", "bytes", "sha256", "upstream_git_blob", "upstream_lfs_sha256")
        )
        name = row["path"]
        if (
            name not in ASSETS
            or name in names
            or type(row["bytes"]) is not int
            or not 1 <= row["bytes"] <= 600000000
            or not re.fullmatch(r"[a-f0-9]{64}", row["sha256"])
        ):
            raise ValueError()
        p = snapshot / name
        if (
            p.is_symlink()
            or not p.resolve().is_relative_to(snapshot.resolve())
            or p.stat().st_size != row["bytes"]
        ):
            raise ValueError()
        if sha(p) != row["sha256"]:
            raise ValueError()
        if row["upstream_lfs_sha256"] is not None:
            if row["upstream_lfs_sha256"] != row["sha256"]:
                raise ValueError()
        elif (
            sha(p, "sha1", f"blob {row['bytes']}\0".encode())
            != row["upstream_git_blob"]
        ):
            raise ValueError()
        names.add(name)
        total += row["bytes"]
    if names != ASSETS:
        raise ValueError()
    return {"model_files": len(names), "model_bytes": total, "model_revision": REVISION}


class Parser(argparse.ArgumentParser):
    def error(self, _message):
        self.exit(2, "ARTIFACT_CHECK_FAILED\n")


def main(argv=None):
    parser = Parser(allow_abbrev=False)
    parser.add_argument("--wheelhouse", type=Path)
    parser.add_argument("--lock", type=Path)
    parser.add_argument("--wheel-manifest", type=Path)
    parser.add_argument("--model-cache", type=Path)
    parser.add_argument("--model-manifest", type=Path)
    args = parser.parse_args(argv)
    try:
        wheels = (args.wheelhouse, args.lock, args.wheel_manifest)
        model = (args.model_cache, args.model_manifest)
        if (
            (any(wheels) and not all(wheels))
            or (any(model) and not all(model))
            or not any(wheels + model)
        ):
            raise ValueError()
        report = {
            "status": "PASS",
            "activation_approved": False,
            "model_load_proven": False,
        }
        if all(wheels):
            report.update(verify_wheels(*wheels))
        if all(model):
            report.update(verify_model(*model))
        print(json.dumps(report, sort_keys=True))
        return 0
    except (
        OSError,
        ValueError,
        TypeError,
        KeyError,
        AttributeError,
        zipfile.BadZipFile,
    ):
        print("ARTIFACT_CHECK_FAILED", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
