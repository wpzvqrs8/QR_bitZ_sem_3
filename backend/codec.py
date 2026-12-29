import json, math, struct, zlib

B45 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:"

def b45encode(buf: bytes) -> str:
    """Base45 (RFC 9285): 2 bytes -> 3 chars from the QR alphanumeric alphabet."""
    out = []
    for i in range(0, len(buf), 2):
        if i + 1 < len(buf):
            n = buf[i] * 256 + buf[i + 1]
            e, n = divmod(n, 2025)
            d, c = divmod(n, 45)
            out += [B45[c], B45[d], B45[e]]
        else:
            d, c = divmod(buf[i], 45)
            out += [B45[c], B45[d]]
    return "".join(out)

def mulberry32(a: int):
    """Tiny seeded PRNG. The JS twin in protocol.js produces identical numbers."""
    a &= 0xFFFFFFFF
    def rnd():
        nonlocal a
        a = (a + 0x6D2B79F5) & 0xFFFFFFFF
        t = ((a ^ (a >> 15)) * (1 | a)) & 0xFFFFFFFF
        t = ((t + (((t ^ (t >> 7)) * (61 | t)) & 0xFFFFFFFF)) & 0xFFFFFFFF) ^ t
        return (t ^ (t >> 14)) / 4294967296
    return rnd

def pick_indices(seed: int, deg: int, K: int) -> list[int]:
    """Which blocks a random packet mixes. Same seed -> same blocks on both sides."""
    rng, got = mulberry32(seed), []
    while len(got) < deg:
        i = int(rng() * K)
        if i not in got:
            got.append(i)
    return got

def robust_soliton_cdf(K: int, c: float = 0.1, delta: float = 0.5) -> list[float]:
    """Degree distribution: mostly low degrees, a few high ones so every block is covered."""
    S = c * math.log(K / delta) * math.sqrt(K)
    pivot = max(1, min(K, round(K / S)))
    p = [0.0] * (K + 1)
    for d in range(1, K + 1):
        rho = 1 / K if d == 1 else 1 / (d * (d - 1))
        tau = S / (K * d) if d < pivot else (max(0.0, S * math.log(S / delta) / K) if d == pivot else 0.0)
        p[d] = rho + tau
    total, acc, cdf = sum(p), 0.0, []
    for d in range(1, K + 1):
        acc += p[d] / total
        cdf.append(acc)
    return cdf

META_FLAG = 0x80                                 # bit 7 of the flags byte: this packet carries file info, not data
META_EVERY = 25                                  # repeat the info packet after every 25 data packets

def _pack(flags: int, sid: int, K: int, n: int, seed: int, deg: int, payload: bytes) -> str:
    """Header + payload + CRC32, written as Base45 text ready for a QR."""
    deg = max(1, min(int(deg), 255))
    body = struct.pack(">BHHIIB", flags, sid, K, n, seed, deg) + payload
    return b45encode(body + struct.pack(">I", zlib.crc32(body)))

def meta_payload(name: str, orig: int, K: int, B: int, dict_id: int) -> bytes:
    """Small JSON (file name, sizes, dictionary) padded with zero bytes to exactly B bytes."""
    raw = name.encode()[:64].decode(errors="ignore")             # short names only, cut on a character edge
    js = json.dumps({"n": raw, "s": orig, "k": K, "b": B, "d": dict_id}, ensure_ascii=False, separators=(",", ":")).encode()
    assert len(js) <= B, "block size too small for the info packet"
    return js.ljust(B, b"\0")

def make_packets(stream: bytes, sid: int, B: int, dict_id: int, name: str, orig: int) -> list[str]:
    """Turn the compressed stream into a looping list of QR-ready text packets (data + info packets)."""
    K = -(-len(stream) // B)
    padded = stream.ljust(K * B, b"\0")
    blocks = [padded[i * B:(i + 1) * B] for i in range(K)]
    cdf = robust_soliton_cdf(K) if K > 1 else [1.0]
    info = _pack(META_FLAG | dict_id, sid, K, len(stream), 0xFFFFFFFF, 0, meta_payload(name, orig, K, B, dict_id))
    packets = []
    for seed in range(max(3 * K, 60)):          # loop length: at least 3K, or the tail never finishes
        if seed % META_EVERY == 0:
            packets.append(info)                # the phone learns the file name early, whenever it joins
        r = mulberry32(seed ^ 0x9E3779B9)()
        deg = next((d + 1 for d, v in enumerate(cdf) if r <= v), K)
        payload = bytearray(B)
        for i in pick_indices(seed, deg, K):    # XOR the chosen blocks together
            for j, byte in enumerate(blocks[i]):
                payload[j] ^= byte
        packets.append(_pack(dict_id, sid, K, len(stream), seed, deg, bytes(payload)))
    return packets
