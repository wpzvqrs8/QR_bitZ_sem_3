// Mode B E2E test against a live FastAPI server:
// 1) upload + download with ~25% random fetch failures
// 2) resume proof (only missing chunks fetched the second time)
// 3) wrong key rejected
// 4) swapped chunks on server with recalculated hashes rejected by AES-GCM
// 5) single bit flip in SQLite rejected by chunk SHA-256 hash
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BACKOFF, download, newKey, upload } from '../frontend/js/relay.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = process.env.QRBITZ_TEST_URL || 'http://127.0.0.1:8765';
const dbPath = process.env.QRBITZ_TEST_DB || path.join(here, '..', 'backend', 'test_e2e.db');

// Speed up retry delays during E2E test so ~25% fault injection finishes fast.
BACKOFF.base = 10;
BACKOFF.max = 40;

const memCache = () => {
  const map = new Map();
  return {
    map,
    keys: async () => [...map.keys()],
    put: async (i, buf) => map.set(i, buf),
    get: async i => map.get(i),
    clear: async () => map.clear(),
  };
};

const sqlExec = code => execFileSync('python', ['-c', `import sqlite3, hashlib\ncon=sqlite3.connect(${JSON.stringify(dbPath)})\n${code}\ncon.commit()\n`]);
const payload = new Uint8Array(crypto.randomBytes(900 * 1024)); // 4 chunks + 1 info chunk
const origHash = crypto.createHash('sha256').update(payload).digest('hex');

// 1. Fault injection (~25% random failures) on upload & download
const realFetch = globalThis.fetch;
let rngState = 123456;
const rand = () => ((rngState = (rngState * 1664525 + 1013904223) >>> 0) / 4294967296);
let injectedDrops = 0;
globalThis.fetch = async (...args) => {
  if (rand() < 0.25) { injectedDrops++; throw new TypeError('simulated drop'); }
  return realFetch(...args);
};

const up1 = await upload(base, payload, 'lab_big.zip');
const [t1, k1] = up1.fragment.split('&').map(s => s.split('=')[1]);
const c1 = memCache();
const res1 = await download(base, t1, k1, c1);
assert.equal(res1.name, 'lab_big.zip');
assert.equal(crypto.createHash('sha256').update(res1.bytes).digest('hex'), origHash);
console.log(`PASS fault-injection upload+download (dropped=${injectedDrops} requests)`);

// 2. Resume: pre-seed cache with chunks 0..1, confirm only 2,3,4 are fetched
globalThis.fetch = realFetch;
const up2 = await upload(base, payload, 'resume_test.zip');
const [t2, k2] = up2.fragment.split('&').map(s => s.split('=')[1]);
const fetchedIdx = [];
const c2 = memCache();
for (const pre of [0, 1]) {
  const b = new Uint8Array(await (await realFetch(`${base}/api/t/${t2}/chunks/${pre}`)).arrayBuffer());
  await c2.put(pre, b);
}
globalThis.fetch = async (url, init) => {
  const m = String(url).match(/\/chunks\/(\d+)$/);
  if (m) fetchedIdx.push(Number(m[1]));
  return realFetch(url, init);
};
const res2 = await download(base, t2, k2, c2);
assert.deepEqual(fetchedIdx.sort((a, b) => a - b), [2, 3, 4]);
assert.equal(crypto.createHash('sha256').update(res2.bytes).digest('hex'), origHash);
console.log('PASS resume fetched only missing chunks:', fetchedIdx);

// 3. Wrong key must fail AES-GCM decryption
globalThis.fetch = realFetch;
const up3 = await upload(base, payload, 'wrongkey.zip');
const [t3] = up3.fragment.split('&').map(s => s.split('=')[1]);
const badKey = (await newKey()).keyText;
await assert.rejects(() => download(base, t3, badKey, memCache()), 'wrong key should reject');
console.log('PASS wrong key rejected');

// 4. Swap chunks 0 and 1 in SQLite AND fix their SHA-256 hashes (AES-GCM AAD/IV must reject!)
const up4 = await upload(base, payload, 'swap.zip');
const [t4, k4] = up4.fragment.split('&').map(s => s.split('=')[1]);
sqlExec(`
a = con.execute("SELECT data, sha256 FROM chunks WHERE transfer_id=? AND idx=0", (${JSON.stringify(t4)},)).fetchone()
b = con.execute("SELECT data, sha256 FROM chunks WHERE transfer_id=? AND idx=1", (${JSON.stringify(t4)},)).fetchone()
con.execute("UPDATE chunks SET data=?, sha256=? WHERE transfer_id=? AND idx=0", (b[0], b[1], ${JSON.stringify(t4)}))
con.execute("UPDATE chunks SET data=?, sha256=? WHERE transfer_id=? AND idx=1", (a[0], a[1], ${JSON.stringify(t4)}))
`);
await assert.rejects(() => download(base, t4, k4, memCache()), 'swapped chunks should fail AES-GCM');
console.log('PASS swapped chunks (with fixed hashes) rejected by AES-GCM');

// 5. Flip 1 bit of ciphertext in SQLite (chunk hash check must reject!)
const up5 = await upload(base, payload, 'flip.zip');
const [t5, k5] = up5.fragment.split('&').map(s => s.split('=')[1]);
sqlExec(`
d = bytearray(con.execute("SELECT data FROM chunks WHERE transfer_id=? AND idx=0", (${JSON.stringify(t5)},)).fetchone()[0])
d[0] ^= 1
con.execute("UPDATE chunks SET data=? WHERE transfer_id=? AND idx=0", (bytes(d), ${JSON.stringify(t5)}))
`);
await assert.rejects(() => download(base, t5, k5, memCache()), /damaged/);
console.log('PASS bit flip in storage rejected by chunk SHA-256');
