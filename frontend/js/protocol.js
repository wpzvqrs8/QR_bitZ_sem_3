const B45 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

export function b45decode(s) {
  const out = [];
  for (let i = 0; i < s.length; i += 3) {
    const c = B45.indexOf(s[i]), d = B45.indexOf(s[i + 1]);
    if (c < 0 || d < 0) return null;
    if (i + 2 < s.length) {
      const e = B45.indexOf(s[i + 2]);
      const n = c + d * 45 + e * 2025;
      if (e < 0 || n > 65535) return null;
      out.push(n >> 8, n & 255);
    } else out.push(c + d * 45);
  }
  return Uint8Array.from(out);
}

const CRC_T = Array.from({length: 256}, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(u8) { let c = 0xFFFFFFFF; for (const b of u8) c = CRC_T[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

export function mulberry32(a) {
  return () => {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export function pickIndices(seed, deg, K) {
  const rng = mulberry32(seed), got = [];
  while (got.length < deg) { const i = Math.floor(rng() * K); if (!got.includes(i)) got.push(i); }
  return got;
}

/** Text from the QR -> packet object, or null if it is damaged (CRC) or not ours. */
export function parsePacket(text) {
  const u = b45decode(text);
  if (!u || u.length < 19) return null;
  const v = new DataView(u.buffer);
  if (crc32(u.subarray(0, u.length - 4)) !== v.getUint32(u.length - 4)) return null;
  return {flags: u[0], sid: v.getUint16(1), K: v.getUint16(3), len: v.getUint32(5),
          seed: v.getUint32(9), deg: u[13], payload: u.slice(14, u.length - 4)};
}

export const isMeta = p => (p.flags & 0x80) !== 0;      // info packet: file name and sizes, no data
export const dictId = p => p.flags & 7;                 // 0 none, 1 web, 2 py, 3 java, 4 mern
/** Info packet -> {n: name, s: original size, k: blocks, b: block size, d: dictionary id} */
export function parseMeta(p) { return JSON.parse(new TextDecoder().decode(p.payload).replace(/\0+$/, '')); }

/** Peeling decoder. add() returns the block numbers solved by this packet (the chain reaction). */
export class LTDecoder {
  constructor(K, B, len) { this.K = K; this.B = B; this.len = len; this.blocks = new Array(K).fill(null); this.done = 0; this.pending = []; }
  add(p) {
    const idx = pickIndices(p.seed, p.deg, this.K);
    this.pending.push({left: idx, data: p.payload.slice()});
    const newly = [];
    for (let again = true; again;) {
      again = false;
      for (const q of this.pending) {
        q.left = q.left.filter(i => {            // XOR out blocks we already know
          if (this.blocks[i]) { for (let j = 0; j < this.B; j++) q.data[j] ^= this.blocks[i][j]; return false; }
          return true;
        });
        if (q.left.length === 1) {               // one unknown left -> it is solved
          const i = q.left[0]; this.blocks[i] = q.data; q.left = []; this.done++; newly.push(i); again = true;
        }
      }
      this.pending = this.pending.filter(q => q.left.length);
    }
    return newly;
  }
  get complete() { return this.done === this.K; }
  bytes() { const out = new Uint8Array(this.K * this.B); this.blocks.forEach((b, i) => out.set(b, i * this.B)); return out.subarray(0, this.len); }
}
