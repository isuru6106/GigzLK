"""Bounded private JSON frames; no pickle, provider errors or executable payloads."""

import json
import struct

MAX_INPUT = 800000
MAX_OUTPUT = 262144


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError()
        result[key] = value
    return result


def exact_read(stream, size):
    chunks = []
    remaining = size
    while remaining:
        chunk = stream.read(remaining)
        if not chunk:
            raise EOFError()
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


def read_frame(stream, limit):
    size = struct.unpack("!I", exact_read(stream, 4))[0]
    if not 1 <= size <= limit:
        raise ValueError()
    return json.loads(exact_read(stream, size), object_pairs_hook=unique)


def write_frame(stream, value, limit):
    raw = json.dumps(value, allow_nan=False, separators=(",", ":")).encode()
    if not 1 <= len(raw) <= limit:
        raise ValueError()
    stream.write(struct.pack("!I", len(raw)))
    stream.write(raw)
    stream.flush()
