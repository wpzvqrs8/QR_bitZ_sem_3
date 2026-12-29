// Mode B client: encrypt in the browser, upload chunks, download chunks, resume. Works in browsers and Node 20+.
const enc = new TextEncoder();
const CHUNK = 256 * 1024;
export const BACKOFF = {base: 500, max: 8000, tries: 6};          // 500 ms, 1 s, 2 s ... capped at 8 s

const b64u = u8 => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const hex = async u8 => [...new Uint8Array(await crypto.subtle.digest('SHA-256', u8))].map(b => b.toString(16).padStart(2, '0')).join('');

/** A fresh AES-256 key. keyText goes into the link after the #, so the server never sees it. */
export async function newKey() {
  const key = await crypto.subtle.generateKey({name: 'AES-GCM', length: 256}, true, ['encrypt', 'decrypt']);
  return {key, keyText: b64u(new Uint8Array(await crypto.subtle.exportKey('raw', key)))};
}
export const importKey = t => crypto.subtle.importKey('raw', unb64u(t), 'AES-GCM', false, ['encrypt', 'decrypt']);

// The chunk number is in the IV and in the authenticated data, so a server cannot swap, drop or reorder chunks unnoticed.
const iv = i => { const v = new Uint8Array(12); new DataView(v.buffer).setUint32(8, i); return v; };
const params = (id, i) => ({name: 'AES-GCM', iv: iv(i), additionalData: enc.encode(id + ':' + i)});
export const seal = async (key, id, i, plain) => new Uint8Array(await crypto.subtle.encrypt(params(id, i), key, plain));
export const open = async (key, id, i, data) => new Uint8Array(await crypto.subtle.decrypt(params(id, i), key, data));

class HttpError extends Error { constructor(status, text) { super(`${status} ${text}`); this.status = status; } }
const ok = async r => { if (!r.ok) throw new HttpError(r.status, await r.text()); return r; };

/** Try again after a pause (doubling each time). Gives up at once on 404/403/413: those will not get better. */
export async function retry(fn) {
  for (let k = 0; ; k++) {
    try { return await fn(); }
    catch (e) {
      if ([403, 404, 413].includes(e.status) || k + 1 >= BACKOFF.tries) throw e;
      await new Promise(r => setTimeout(r, Math.min(BACKOFF.base * 2 ** k, BACKOFF.max)));
    }
  }
}

/** Upload a zip (Uint8Array). Returns {id, code, fragment, expiresAt, multiUse}. */
export async function upload(base, bytes, name, onProgress = () => {}, opts = {}) {
  const n = Math.ceil(bytes.length / CHUNK), {key, keyText} = await newKey();
  const multiUse = Boolean(opts.multiUse);
  const t = await retry(() => fetch(base + '/api/t', {method: 'POST', headers: {'content-type': 'application/json'},
    body: JSON.stringify({
      n_chunks: n, chunk_size: CHUNK, total_bytes: bytes.length,
      multi_use: multiUse, share_key: opts.shareCode === false ? null : keyText,
    })}).then(ok).then(r => r.json()));
  const put = (i, data) => retry(() => fetch(`${base}/api/t/${t.id}/chunks/${i}`,
    {method: 'PUT', headers: {'X-Upload-Token': t.upload_token}, body: data}).then(ok));
  for (let i = 0; i < n; i++) { await put(i, await seal(key, t.id, i, bytes.subarray(i * CHUNK, (i + 1) * CHUNK))); onProgress(i + 1, n); }
  const info = enc.encode(JSON.stringify({name, size: bytes.length, sha256: await hex(bytes), n}));   // the name travels encrypted
  await put(n, await seal(key, t.id, n, info));
  await retry(() => fetch(`${base}/api/t/${t.id}/complete`, {method: 'POST', headers: {'X-Upload-Token': t.upload_token}}).then(ok));
  return {id: t.id, code: t.code, expiresAt: t.expires_at, multiUse: Boolean(t.multi_use), fragment: `t=${t.id}&k=${keyText}`};
}

/** Resolve a 6-character alphanumeric share code to {id, key, multi_use, expires_at, remaining_sec}. */
export async function lookupCode(base, code) {
  const clean = String(code || '').trim().toUpperCase();
  const r = await fetch(`${base}/api/code/${encodeURIComponent(clean)}`);
  if (!r.ok) {
    let msg = await r.text();
    try { msg = JSON.parse(msg).detail || msg; } catch {}
    throw new HttpError(r.status, msg);
  }
  return r.json();
}

/** Download, verify and decrypt. cache = {keys(), put(i, u8), get(i)} (IndexedDB in the browser): chunks already there are never fetched again. */
export async function download(base, id, keyText, cache, onProgress = () => {}) {
  const key = await importKey(keyText);
  const m = await retry(() => fetch(`${base}/api/t/${id}`).then(async r => { if (r.status === 425) throw new HttpError(425, 'wait'); return ok(r); }).then(r => r.json()));
  const have = new Set(await cache.keys()), todo = [];
  for (let i = 0; i <= m.n_chunks; i++) if (!have.has(i)) todo.push(i);
  let done = have.size;
  let failed = false;                                              // one failure stops the other workers too
  const worker = async () => { try {                               // 3 workers = 3 chunks in flight
    while (todo.length && !failed) {
      const i = todo.shift();
      const buf = await retry(async () => {
        const r = await fetch(`${base}/api/t/${id}/chunks/${i}`).then(ok);
        const b = new Uint8Array(await r.arrayBuffer());
        if (await hex(b) !== m.hashes[i]) throw new Error('chunk damaged in transit');   // never store a bad chunk
        return b;
      });
      await cache.put(i, buf); onProgress(++done, m.n_chunks + 1);
    }
  } catch (e) { failed = true; throw e; } };
  await Promise.all([worker(), worker(), worker()]);
  const info = JSON.parse(new TextDecoder().decode(await open(key, id, m.n_chunks, await cache.get(m.n_chunks))));
  const out = new Uint8Array(info.size);
  for (let i = 0, at = 0; i < m.n_chunks; i++) { const p = await open(key, id, i, await cache.get(i)); out.set(p, at); at += p.length; }
  if (await hex(out) !== info.sha256) throw new Error('file does not match its checksum');
  await fetch(`${base}/api/t/${id}/done`, {method: 'POST'}).catch(() => {});   // free the server copy
  if (cache.clear) await cache.clear();                                         // and the phone's copy of the chunks
  return {name: info.name, bytes: out};
}
