"""Synthetic private-protocol child faults. Never included in runtime images."""

import json
import os
import struct
import sys
import time


def read():
    header = sys.stdin.buffer.read(4)
    if not header:
        raise EOFError()
    size = struct.unpack("!I", header)[0]
    if size > 800000:
        raise ValueError()
    return json.loads(sys.stdin.buffer.read(size))


def send(value):
    raw = json.dumps(value).encode()
    sys.stdout.buffer.write(struct.pack("!I", len(raw)) + raw)
    sys.stdout.buffer.flush()


scenario = sys.argv[1]
hello = read()
if scenario == "startup-hang":
    time.sleep(60)
if scenario == "startup-crash":
    os._exit(17)
send(
    {
        "id": hello["id"],
        "state": "ready",
        "model_revision": "0" * 40 if scenario == "wrong-revision" else None,
    }
)
while True:
    try:
        request = read()
    except EOFError:
        break
    if scenario == "crash":
        os._exit(17)
    if scenario in {"hang", "late"}:
        time.sleep(60 if scenario == "hang" else 0.8)
    send(
        {
            "id": "foreign" if scenario == "wrong-id" else request["id"],
            "state": "result",
            "result_json": '{"fixture":true}',
            "vector": None,
        }
    )
