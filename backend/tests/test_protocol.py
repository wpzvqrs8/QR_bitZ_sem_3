"""Tests for the Mode A wire protocol (Base45, PRNG, LT fountain code, CRC, info packet)."""

import json
import os
import random
import struct
import sys
import zlib

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import codec


def b45decode(text: str) -> bytes | None:
    """Inverse of codec.b45encode for round-trip tests."""
    out = bytearray()
    for i in range(0, len(text), 3):
        c, d = codec.B45.find(text[i]), codec.B45.find(text[i + 1]) if i + 1 < len(text) else -1
        if c < 0 or d < 0:
            return None
        if i + 2 < len(text):
            e = codec.B45.find(text[i + 2])
            n = c + d * 45 + e * 2025
            if e < 0 or n > 65535:
                return None
            out += bytes([n >> 8, n & 255])
        else:
            out.append(c + d * 45)
    return bytes(out)


def parse_packet(text: str) -> dict | None:
    """Python twin of parsePacket() in protocol.js."""
    raw = b45decode(text)
    if not raw or len(raw) < 19:
        return None
    if (zlib.crc32(raw[:-4]) & 0xFFFFFFFF) != struct.unpack(">I", raw[-4:])[0]:
        return None
    flags, sid, K, length, seed, deg = struct.unpack(">BHHIIB", raw[:14])
    return {"flags": flags, "sid": sid, "K": K, "len": length, "seed": seed, "deg": deg, "payload": raw[14:-4]}


def peel_decode(packets: list[str], loss: float = 0.0, start: int = 0) -> tuple[bytes, dict]:
    """Peeling decoder twin of LTDecoder in protocol.js, simulating loss and random start."""
    rng = random.Random(42)
    meta = None
    blocks: list[bytes | None] = []
    pending: list[list] = []
    K = B = length = 0
    done = 0
    for step in range(len(packets) * 6):
        pkt = packets[(start + step) % len(packets)]
        if rng.random() < loss:
            continue
        p = parse_packet(pkt)
        assert p is not None
        if p["flags"] & codec.META_FLAG:
            meta = json.loads(p["payload"].rstrip(b"\0").decode())
            continue
        if not K:
            K, B, length = p["K"], len(p["payload"]), p["len"]
            blocks = [None] * K
        idx = codec.pick_indices(p["seed"], p["deg"], K)
        pending.append([idx, bytearray(p["payload"])])
        again = True
        while again:
            again = False
            for q in pending:
                left = []
                for i in q[0]:
                    if blocks[i] is not None:
                        for j in range(B):
                            q[1][j] ^= blocks[i][j]
                    else:
                        left.append(i)
                q[0] = left
                if len(left) == 1:
                    i = left[0]
                    blocks[i] = bytes(q[1])
                    q[0] = []
                    done += 1
                    again = True
            pending = [q for q in pending if q[0]]
        if done == K and meta is not None:
            return b"".join(blocks)[:length], meta  # type: ignore[arg-type]
    raise AssertionError(f"Failed to complete decode: {done}/{K}")


def test_mulberry32_matches_spec():
    """First three PRNG outputs must match the JS twin exactly."""
    rng = codec.mulberry32(12345)
    vals = [round(rng(), 9) for _ in range(3)]
    assert vals == [0.979728268, 0.306752264, 0.484205422]


def test_roundtrip_with_dict_and_30_percent_loss():
    """Compressed stream using a preset dictionary survives 30% packet loss and mid-loop join."""
    zdict = b"def solve(x):\n    return x + 1\nimport math\n" * 64
    source = ("def solve(x):\n    import math\n    return math.sqrt(x + 1)\n" * 900).encode()
    co = zlib.compressobj(9, zlib.DEFLATED, 15, 9, zlib.Z_DEFAULT_STRATEGY, zdict)
    stream = co.compress(source) + co.flush()
    packets = codec.make_packets(stream, sid=777, B=300, dict_id=2, name="lab_démo.py", orig=len(source))
    out, meta = peel_decode(packets, loss=0.30, start=17)
    assert meta["n"] == "lab_démo.py"
    assert meta["d"] == 2
    assert meta["s"] == len(source)
    decomp = zlib.decompressobj(zdict=zdict).decompress(out)
    assert decomp == source


def test_corrupted_packet_fails_crc():
    """Flipping one Base45 character must cause CRC rejection."""
    packets = codec.make_packets(b"hello world" * 100, sid=1, B=200, dict_id=0, name="a.txt", orig=1100)
    p = packets[1]
    bad_char = "A" if p[5] != "A" else "B"
    corrupted = p[:5] + bad_char + p[6:]
    assert parse_packet(corrupted) is None


def test_info_packet_utf8_truncation():
    """Long Unicode file names are trimmed to <= 64 UTF-8 bytes without breaking decoding."""
    long_name = "lab_project_" + ("é" * 50) + ".py"
    packets = codec.make_packets(b"x" * 400, sid=9, B=200, dict_id=1, name=long_name, orig=400)
    info = parse_packet(packets[0])
    assert info is not None and (info["flags"] & codec.META_FLAG)
    meta = json.loads(info["payload"].rstrip(b"\0").decode())
    assert len(meta["n"].encode()) <= 64
    assert meta["k"] == 2 and meta["b"] == 200 and meta["d"] == 1
