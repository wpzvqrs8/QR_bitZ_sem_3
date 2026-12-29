import { PunchBoard } from './board.js';
import { idbCache } from './cache.js';
import { initNav } from './nav.js';
import { dictId, isMeta, LTDecoder, parseMeta, parsePacket } from './protocol.js';
import { download, lookupCode } from './relay.js';
import { startScanner } from './scanner.js';

const API = window.QRBITZ_API || '';
const DICT_NAMES = ['', 'web', 'py', 'java', 'mern'];
const $ = id => document.getElementById(id);
const fmtBytes = b => b < 1024 ? `${b} B` : b < 2 ** 20 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 2 ** 20).toFixed(2)} MB`;
const hexBytes = u8 => [...u8].map(b => b.toString(16).padStart(2, '0')).join(' ');
const sha256Hex = async u8 => [...new Uint8Array(await crypto.subtle.digest('SHA-256', u8))].map(b => b.toString(16).padStart(2, '0')).join('');

const board = new PunchBoard({
  cardEl: $('punch-card'),
  gridEl: $('pc-grid'),
  printsEl: $('pc-prints'),
  trayFillEl: $('tray-fill'),
  trayPctEl: $('tray-pct'),
  trayNameEl: $('tray-name'),
  flightLayerEl: $('flight-layer'),
});

let scanner = null;
let mode = 'a';
let lockedSid = null;
let otherSidCount = 0;
let decoder = null;
let meta = null;
let seenSeeds = new Set();
let packetsCollected = 0;
let missedFrames = 0;
let missStreak = 0;
let dictPromise = null;
let finalizing = false;
let resultBlob = null;
let resultName = '';
let relayId = '';
let relayKey = '';
let relayBusy = false;

function setStatus(title, count, hint) {
  $('rec-title').textContent = title;
  if (count !== undefined) $('rec-count').textContent = count;
  if (hint !== undefined) $('rec-hint').textContent = hint;
}

function setFooter(text) {
  $('rec-footer').textContent = text;
}

function loadDict(id) {
  if (!id || !DICT_NAMES[id]) return Promise.resolve(null);
  return fetch(`./dicts/dict-${DICT_NAMES[id]}.bin`).then(r => {
    if (!r.ok) throw new Error('Dictionary missing offline.');
    return r.arrayBuffer();
  }).then(buf => new Uint8Array(buf));
}

function parseContainer(buf) {
  if (buf.length < 34) throw new Error('Container too short.');
  const expected = [...buf.subarray(0, 32)].map(b => b.toString(16).padStart(2, '0')).join('');
  const nameLen = buf[32];
  const name = new TextDecoder().decode(buf.subarray(33, 33 + nameLen));
  const data = buf.subarray(33 + nameLen);
  return { expected, name, data };
}

async function renderPreview(name, bytes) {
  const pre = $('preview-box');
  pre.innerHTML = '';
  if (name.toLowerCase().endsWith('.zip') && window.JSZip) {
    try {
      const zip = await window.JSZip.loadAsync(bytes);
      const names = Object.keys(zip.files).filter(k => !zip.files[k].dir).sort();
      pre.textContent = names.slice(0, 80).join('\n') + (names.length > 80 ? `\n... and ${names.length - 80} more` : '');
      return;
    } catch {}
  }
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 12000));
  pre.textContent = text + (bytes.length > 12000 ? '\n... (truncated preview)' : '');
}

async function showResult({ name, bytes, hash, summary }) {
  resultName = name;
  resultBlob = new Blob([bytes]);
  $('stage-active').hidden = true;
  $('result-shell').hidden = false;
  $('result-card').hidden = false;
  $('res-name').textContent = name;
  $('res-hash').textContent = hash;
  $('res-summary').textContent = summary;
  requestAnimationFrame(() => $('res-swipe').classList.add('is-drawn'));
  await renderPreview(name, bytes);

  const shareBtn = $('share-btn');
  const file = new File([resultBlob], name);
  shareBtn.hidden = !(navigator.canShare && navigator.canShare({ files: [file] }));
}

function showError(msg, retryFn) {
  $('rec-error-text').textContent = msg;
  $('rec-error').hidden = false;
  $('rec-retry-btn').hidden = !retryFn;
  $('rec-retry-btn').onclick = retryFn || null;
}

async function finalizeModeA(dId) {
  if (finalizing) return;
  finalizing = true;
  scanner?.stop();
  scanner = null;
  setStatus('Checking', `${decoder.done} / ${decoder.K} blocks`, 'Checking the file.');
  try {
    const rawStream = decoder.bytes();
    const zdict = dictPromise ? await dictPromise : null;
    const inflated = window.pako.inflate(rawStream, dId && zdict ? { dictionary: zdict } : undefined);
    const { expected, name, data } = parseContainer(inflated);
    const actual = await sha256Hex(data);
    if (actual !== expected) {
      setStatus('Mismatch', `${decoder.done} / ${decoder.K} blocks`, 'Checksum does not match. Scan again.');
      showError('Checksum does not match. Scan again.', resetAll);
      return;
    }
    await board.dropIntoTray();
    const ratio = (packetsCollected / Math.max(1, decoder.K)).toFixed(2);
    await showResult({
      name,
      bytes: data,
      hash: actual,
      summary: `${fmtBytes(data.length)} received · ${fmtBytes(rawStream.length)} sent · ${packetsCollected} frames used · ${missedFrames} missed · ${ratio} frames/block`,
    });
  } catch (err) {
    showError(err.message || 'Could not unpack stream. Scan again.', resetAll);
  }
}

function onScanHit({ text, hint }) {
  if (text.includes('#t=')) {
    const frag = text.slice(text.indexOf('#') + 1);
    location.hash = frag;
    return;
  }
  const p = parsePacket(text);
  if (!p) { missedFrames++; return; }
  if (lockedSid === null) lockedSid = p.sid;
  if (p.sid !== lockedSid) {
    otherSidCount++;
    if (otherSidCount >= 3) $('rec-hint').textContent = 'Another transfer is in view.';
    return;
  }
  missStreak = 0;
  const dId = dictId(p);

  if (isMeta(p)) {
    try {
      meta = parseMeta(p);
      setStatus(`Receiving ${meta.n}`, `${decoder ? decoder.done : 0} / ${meta.k} blocks`, `Receiving ${meta.n} (from the info packet)`);
      if (!decoder) {
        decoder = new LTDecoder(meta.k, meta.b, p.len);
        board.reset(meta.k, { name: meta.n, sourceEl: $('viewfinder') });
      }
      if (!dictPromise) dictPromise = loadDict(dId);
    } catch {}
    return;
  }

  if (!decoder) {
    decoder = new LTDecoder(p.K, p.payload.length, p.len);
    board.reset(p.K, { name: 'Transfer', sourceEl: $('viewfinder') });
  }
  if (!dictPromise) dictPromise = loadDict(dId);
  if (seenSeeds.has(p.seed)) return;
  seenSeeds.add(p.seed);
  packetsCollected++;

  const solved = decoder.add(p);
  const title = meta ? `Receiving ${meta.n}` : 'Receiving';
  const baseHint = hint || `Reading. ${packetsCollected} packets collected.`;
  setStatus(title, `${decoder.done} / ${decoder.K} blocks`, baseHint);

  if (solved.length) {
    const first = solved[0];
    const head = decoder.blocks[first].subarray(0, 3);
    $('rec-last').textContent = `#${String(first).padStart(3, '0')}  ${hexBytes(head)}  ·  ${solved.length} ${solved.length === 1 ? 'block' : 'blocks'} from one packet`;
    solved.forEach((idx, i) => board.markSolved(idx, decoder.blocks[idx], { staggerIndex: i }));
  }
  if (decoder.complete) finalizeModeA(dId);
}

async function startModeA() {
  mode = 'a';
  $('viewfinder').closest('.viewfinder-shell').hidden = false;
  $('net-strip').hidden = true;
  $('rec-last').hidden = false;
  setFooter('Decoded on this phone. Nothing is uploaded.');
  setStatus('Receiving', '0 / 0 blocks', 'Point the camera at the code on the screen.');
  board.reset(40, { name: 'Waiting', sourceEl: $('viewfinder') });
  try {
    scanner = await startScanner($('camera'), {
      onResult: onScanHit,
      onMiss: () => {
        missedFrames++;
        missStreak++;
        if (packetsCollected > 0 && missStreak > 12) {
          $('rec-hint').textContent = missStreak > 28 ? 'Hold steady.' : 'Missed a frame. The next one covers it.';
        }
      },
    });
  } catch (err) {
    showError(err.message || 'Camera permission denied. Enable camera access and reload.', startModeA);
  }
}

async function startModeB(id, keyText) {
  if (relayBusy) return;
  relayBusy = true;
  mode = 'b';
  relayId = id;
  relayKey = keyText;
  scanner?.stop();
  scanner = null;
  $('rec-error').hidden = true;
  $('viewfinder').closest('.viewfinder-shell').hidden = true;
  $('net-strip').hidden = false;
  $('rec-last').hidden = true;
  setFooter('Cloud Transfer · encrypted chunks expire automatically after 10 minutes.');
  setStatus('Fetching', '0 / 0 chunks', 'Link read. Preparing chunks.');

  const baseCache = idbCache(id);
  const existingKeys = await baseCache.keys().catch(() => []);
  const seenChunks = new Map();
  let totalChunks = Math.max(existingKeys.length, 1);
  let boardSized = false;
  let lane = 0;

  const lanes = [...$('net-strip').querySelectorAll('.net-lane')];
  const watchedCache = {
    keys: () => baseCache.keys(),
    get: i => baseCache.get(i),
    clear: () => baseCache.clear(),
    async put(i, bytes) {
      await baseCache.put(i, bytes);
      seenChunks.set(i, bytes);
      const laneEl = lanes[lane++ % lanes.length];
      if (laneEl) laneEl.textContent = `#${String(i).padStart(2, '0')} · ${fmtBytes(bytes.length)} · hash ok`;
      board.markSolved(i, bytes, { staggerIndex: 0 });
    },
  };

  board.reset(totalChunks, { name: 'Encrypted transfer', sourceEl: $('net-strip') });
  existingKeys.forEach(k => board.markSolved(k, new Uint8Array([k & 255]), { immediate: true }));

  try {
    const res = await download(API, id, keyText, watchedCache, (done, total) => {
      if (!boardSized || total !== totalChunks) {
        totalChunks = total;
        boardSized = true;
        board.reset(total, { name: 'Encrypted transfer', sourceEl: $('net-strip') });
        existingKeys.forEach(k => board.markSolved(k, new Uint8Array([k & 255]), { immediate: true }));
        for (const [idx, buf] of seenChunks.entries()) board.markSolved(idx, buf, { immediate: true });
      }
      setStatus('Fetching', `${done} / ${total} chunks`, done === total ? 'Checking the file.' : `Link read. Fetching ${total} chunks.`);
    });
    const hash = await sha256Hex(res.bytes);
    await board.dropIntoTray();
    await showResult({
      name: res.name,
      bytes: res.bytes,
      hash,
      summary: `${fmtBytes(res.bytes.length)} decrypted and verified`,
    });
  } catch (err) {
    if (err.status === 404) {
      setStatus('Expired', `${existingKeys.length} cached`, 'This transfer expired. Ask the sender to send it again.');
      showError('This transfer expired. Ask the sender to send it again.', null);
    } else if (!navigator.onLine) {
      const saved = (await baseCache.keys().catch(() => [])).length;
      setStatus('Paused', `${saved} saved`, `Connection lost. ${saved} chunks are saved on this phone.`);
      showError(`Connection lost. ${saved} chunks are saved on this phone.`, () => startModeB(id, keyText));
    } else {
      setStatus('Paused', '', 'Paused. Waiting for the connection.');
      showError(err.message || 'Paused. Waiting for the connection.', () => startModeB(id, keyText));
    }
  } finally {
    relayBusy = false;
  }
}

function routeFromHash() {
  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  const t = params.get('t');
  const k = params.get('k');
  if (t && k) { startModeB(t, k); return true; }
  return false;
}

function resetAll() {
  scanner?.stop();
  scanner = null;
  lockedSid = null;
  otherSidCount = 0;
  decoder = null;
  meta = null;
  seenSeeds.clear();
  packetsCollected = 0;
  missedFrames = 0;
  missStreak = 0;
  dictPromise = null;
  finalizing = false;
  resultBlob = null;
  $('rec-error').hidden = true;
  $('result-shell').hidden = true;
  $('result-card').hidden = true;
  $('res-swipe').classList.remove('is-drawn');
  $('stage-active').hidden = false;
  if (location.hash) history.replaceState(null, '', location.pathname);
  startModeA();
}

function init() {
  initNav();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});

  $('download-btn').addEventListener('click', () => {
    if (!resultBlob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(resultBlob);
    a.download = resultName || 'download';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  $('share-btn').addEventListener('click', async () => {
    if (!resultBlob || !navigator.share) return;
    await navigator.share({ files: [new File([resultBlob], resultName)] }).catch(() => {});
  });
  $('again-btn').addEventListener('click', resetAll);

  const codeForm = $('code-form');
  if (codeForm) {
    codeForm.addEventListener('submit', async e => {
      e.preventDefault();
      const raw = ($('code-input').value || '').trim().toUpperCase();
      if (raw.length !== 6) {
        showError('Enter the 6-character alphanumeric share code.', null);
        return;
      }
      $('rec-error').hidden = true;
      $('code-submit-btn').disabled = true;
      try {
        const found = await lookupCode(API, raw);
        $('code-input').value = '';
        await startModeB(found.id, found.key);
      } catch (err) {
        showError(err.message || 'Code not found, expired, or already claimed.', null);
      } finally {
        $('code-submit-btn').disabled = false;
      }
    });
  }

  window.addEventListener('hashchange', () => { routeFromHash(); });
  window.addEventListener('offline', () => {
    if (mode === 'b' && !finalizing && relayId) {
      idbCache(relayId).keys().then(ks => {
        setStatus('Offline', `${ks.length} saved`, `Connection lost. ${ks.length} chunks are saved on this phone.`);
      }).catch(() => {});
    }
  });
  window.addEventListener('online', () => {
    if (mode === 'b' && relayId && relayKey && $('result-card').hidden && !relayBusy) {
      setStatus('Resuming', '', 'Back online. Fetching the chunks that are missing.');
      startModeB(relayId, relayKey);
    }
  });

  if (!routeFromHash()) startModeA();
}

init();
