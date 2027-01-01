"""Internal bounded JSON protocol. No DB, grant, custody or settlement capability."""

import json
import os
import sys


def main():
    # Keep only the private protocol descriptor; native/library print output and
    # traceback/provider diagnostics must never enter responses or logs.
    protocol = os.fdopen(os.dup(sys.stdout.fileno()), "wb")
    null = os.open(os.devnull, os.O_WRONLY)
    os.dup2(null, sys.stdout.fileno())
    os.dup2(null, sys.stderr.fileno())
    os.close(null)
    try:
        from .contracts import Snapshot, SourceKey
        from .inference import MAX_REPLY
        from .processing import E5Encoder, Processor

        raw = sys.stdin.buffer.read(800001)
        if len(raw) > 800000:
            return 1
        data = json.loads(raw)
        if set(data) != {"mode", "snapshot", "purpose"} or data["mode"] not in {"default", "e5"}:
            return 1
        fields = data["snapshot"]
        source = SourceKey(**fields.pop("source"))
        snapshot = Snapshot(source=source, **fields)
        processor = Processor(E5Encoder() if data["mode"] == "e5" else None)
        value = processor.process(snapshot, data["purpose"])
        result = json.dumps({"result_json": value.result_json,
                             "vector": value.vector}, allow_nan=False).encode()
        if len(result) > MAX_REPLY:
            return 1
        protocol.write(result)
        protocol.flush()
        return 0
    finally:
        protocol.close()


if __name__ == "__main__":
    sys.exit(main())
