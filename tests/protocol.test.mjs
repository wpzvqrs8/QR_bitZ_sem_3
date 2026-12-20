// Cross-language Mode A decode test: Python encodes, JS (protocol.js) decodes at 0, 12, 35, and 50% loss.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { mulberry32, parsePacket, isMeta, dictId, parseMeta, LTDecoder } from '../frontend/js/protocol.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const backend = path.join(here, '..', 'backend');

// 1. PRNG cross-check
const rng = mulberry32(12345);
const gotRng = [0, 1, 2].map(() => Number(rng().toFixed(9)));
assert.deepEqual(gotRng, [0.979728268, 0.306752264, 0.484205422], 'mulberry32 mismatch');

// 2. Ask Python codec.py to encode a deterministic 50 KB buffer (sliced to ~10 KB compressed)
const pyScript = `
import json, sys, hashlib, random
sys.path.insert(0, ${JSON.stringify(backend)})
import codec
rng = random.Random(2026)
raw = bytes(rng.getrandbits(8) for _ in range(9800))
pkts = codec.make_packets(raw, sid=4242, B=300, dict_id=3, name="lab_héllo_" + "é"*40 + ".java", orig=50000)
print(json.dumps({"pkts": pkts, "sha": hashlib.sha256(raw).hexdigest(), "len": len(raw)}))
`;
const { pkts, sha, len } = JSON.parse(execFileSync('python', ['-c', pyScript], { maxBuffer: 20 * 1024 * 1024 }).toString());

const cryptoSha = async u8 => {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', u8);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
};

// 3. Test 0%, 12%, 35%, 50% packet loss joining mid-loop
for (const loss of [0, 0.12, 0.35, 0.50]) {
  const prng = mulberry32(Math.round(loss * 1000) + 99);
  const start = Math.floor(prng() * pkts.length);
  let dec = null, meta = null, shown = 0, used = 0;
  for (let s = 0; s < pkts.length * 10; s++) {
    shown++;
    if (prng() < loss) continue;
    const p = parsePacket(pkts[(start + s) % pkts.length]);
    assert.ok(p, 'valid packet failed parsePacket');
    if (isMeta(p)) { meta = parseMeta(p); assert.equal(dictId(p), 3); continue; }
    used++;
    if (!dec) dec = new LTDecoder(p.K, p.payload.length, p.len);
    dec.add(p);
    if (dec.complete && meta) break;
  }
  assert.ok(dec?.complete, `loss=${loss}: incomplete decode`);
  assert.ok(meta, `loss=${loss}: info packet not seen`);
  assert.equal(dec.len, len);
  assert.equal(meta.s, 50000);
  assert.equal(meta.d, 3);
  assert.ok(Buffer.byteLength(meta.n, 'utf8') <= 64, 'info name > 64 bytes');
  assert.equal(await cryptoSha(dec.bytes()), sha, `loss=${loss}: sha mismatch`);
  console.log(`PASS loss=${Math.round(loss * 100)}% K=${dec.K} shown=${shown} used=${used} ratio=${(shown / dec.K).toFixed(2)}`);
}

// 4. Corrupted packet check
const bad = pkts[1].slice(0, 4) + (pkts[1][4] === '0' ? '1' : '0') + pkts[1].slice(5);
assert.equal(parsePacket(bad), null, 'corrupted packet passed CRC');
console.log('PASS PRNG, cross-language decode, info packet, CRC rejection');
