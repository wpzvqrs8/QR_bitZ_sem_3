import { clean, LIMITS, modeFor } from './filter.js';
import { initNav } from './nav.js';
import { createPlayer, drawLinkQr } from './qrplayer.js';
import { upload } from './relay.js';
import { getSettings, openSettings, setFps } from './settings.js';

const API = window.QRBITZ_API || '';
const $ = id => document.getElementById(id);

const fmtBytes = b => {
  if (b < 1024) return `${b} B`;
  if (b < 2 ** 20) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 2 ** 20).toFixed(2)} MB`;
};
const fmtTime = sec => sec >= 120 ? `${Math.round(sec / 60)} min` : `${Math.max(1, Math.round(sec))} s`;

const initial = getSettings();
const state = {
  files: [],
  skipped: { count: 0, bytes: 0, reasons: [] },
  cleanBytes: 0,
  mode: 'qr',
  encodeData: null,
  ecc: initial.ecc,
  fps: initial.fps,
  block: initial.block,
  stripOutputs: initial.stripOutputs,
  uploading: false,
  relayLink: '',
  multiUse: false,
  shareCode: '',
  expiresAt: 0,
  countdownTimer: 0,
  pendingRelay: false,
};

const player = createPlayer($('qr-canvas'), {
  onFrame(idx, loop, total) {
    $('qr-caption').textContent = `Frame ${idx + 1} / ${total} · Loop ${loop + 1}`;
    const cells = $('playhead').children;
    const active = Math.min(cells.length - 1, Math.floor((idx / Math.max(1, total)) * cells.length));
    for (let i = 0; i < cells.length; i++) cells[i].classList.toggle('is-active', i === active);
  },
  onState({ paused }) {
    const btn = $('pause-btn');
    if (btn) btn.textContent = paused ? 'Resume' : 'Pause';
  },
});

function buildStrip(el, count) {
  el.innerHTML = '';
  for (let i = 0; i < count; i++) {
    const cell = document.createElement('span');
    cell.className = 'strip-cell';
    el.appendChild(cell);
  }
}

function qrTargetPx() {
  const short = Math.min(window.innerWidth, window.innerHeight);
  return Math.max(240, Math.min(540, Math.round(short * 0.68)));
}

function showMsg(text, kind = '') {
  const el = $('status-line');
  el.textContent = text;
  el.className = 'status-line' + (kind ? ` is-${kind}` : '');
  el.hidden = !text;
}

function skipReasons(fileList) {
  const found = new Set();
  for (const f of fileList) {
    const p = (f.webkitRelativePath || f.name).replace(/\\/g, '/');
    const parts = p.split('/');
    for (const seg of parts.slice(0, -1)) {
      if (['node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist', 'build', '.next', 'target', '.idea', '.vscode', '.ipynb_checkpoints'].includes(seg)) found.add(seg);
    }
    if (/\.pyc$/.test(p)) found.add('*.pyc');
    if (/\.DS_Store$/.test(p)) found.add('.DS_Store');
    if (/Thumbs\.db$/.test(p)) found.add('Thumbs.db');
  }
  return [...found];
}

function stopCountdown() {
  if (state.countdownTimer) { clearInterval(state.countdownTimer); state.countdownTimer = 0; }
}

function startCountdown(expiresAtSec) {
  stopCountdown();
  state.expiresAt = expiresAtSec || 0;
  const tick = () => {
    const left = Math.max(0, Math.floor(state.expiresAt - Date.now() / 1000));
    const mm = String(Math.floor(left / 60)).padStart(2, '0');
    const ss = String(left % 60).padStart(2, '0');
    const cd = $('cloud-countdown');
    const ex = $('b-expires');
    if (left <= 0) {
      if (cd) cd.textContent = 'Expired';
      if (ex) ex.textContent = 'Expired';
      stopCountdown();
      return;
    }
    if (cd) cd.textContent = `${mm}:${ss} left`;
    if (ex) ex.textContent = `${mm}:${ss} left`;
  };
  tick();
  state.countdownTimer = setInterval(tick, 1000);
}

function updateSlowWarning() {
  const warn = $('slow-warn');
  if (state.mode !== 'qr' || !state.encodeData) { warn.hidden = true; return; }
  const sec = (state.encodeData.K * 1.5) / state.fps;
  if (sec > LIMITS.slowSeconds) {
    $('slow-warn-text').textContent = `This will take about ${Math.ceil(sec / 60)} minutes on screen. Cloud Transfer is faster for this size.`;
    warn.hidden = false;
  } else {
    warn.hidden = true;
  }
  $('row-about').textContent = `About ${fmtTime(sec)}`;
}

function clearAllFiles(msg = '') {
  state.files = [];
  state.skipped = { count: 0, bytes: 0, reasons: [] };
  state.cleanBytes = 0;
  state.encodeData = null;
  state.relayLink = '';
  state.shareCode = '';
  state.pendingRelay = false;
  stopCountdown();
  player.stop();
  $('file-input').value = '';
  $('folder-input').value = '';
  if ($('cloud-perm')) $('cloud-perm').hidden = true;
  if ($('share-code-box')) $('share-code-box').hidden = true;
  if ($('qr-player-wrap')) $('qr-player-wrap').hidden = true;
  if ($('empty-stage')) $('empty-stage').hidden = false;
  if ($('qr-label-a')) $('qr-label-a').classList.remove('is-live');
  if ($('link-qr-wrap')) $('link-qr-wrap').hidden = true;
  if ($('empty-stage-b')) $('empty-stage-b').hidden = false;
  if ($('qr-label-b')) $('qr-label-b').classList.remove('is-live');
  if ($('playhead')) $('playhead').innerHTML = '';
  if ($('qr-caption')) $('qr-caption').textContent = 'Waiting for frames · Cover the screen for 2 seconds to test recovery';
  $('mode-note').textContent = state.mode === 'relay'
    ? 'Upload to get a 6-char share code and QR link (expires in 10 minutes).'
    : 'Files up to 2 MB stream over QR codes with no internet on the phone.';
  showMsg(msg);
  renderSummary();
}

function removeFileAt(index) {
  const removed = state.files.splice(index, 1)[0];
  if (!removed) return;
  state.cleanBytes = state.files.reduce((n, x) => n + x.file.size, 0);
  state.encodeData = null;
  state.relayLink = '';
  state.shareCode = '';
  state.pendingRelay = false;
  stopCountdown();
  player.stop();
  if ($('cloud-perm')) $('cloud-perm').hidden = true;
  if ($('share-code-box')) $('share-code-box').hidden = true;
  if ($('qr-player-wrap')) $('qr-player-wrap').hidden = true;
  if ($('empty-stage')) $('empty-stage').hidden = false;
  if ($('qr-label-a')) $('qr-label-a').classList.remove('is-live');
  if ($('link-qr-wrap')) $('link-qr-wrap').hidden = true;
  if ($('empty-stage-b')) $('empty-stage-b').hidden = false;
  if ($('qr-label-b')) $('qr-label-b').classList.remove('is-live');
  if (!state.files.length) {
    clearAllFiles('All files removed.');
    return;
  }
  const pickedMode = modeFor(state.cleanBytes);
  if (state.mode === 'qr' && pickedMode === 'relay') {
    state.pendingRelay = true;
    $('cloud-perm-text').textContent = `Remaining files total ${fmtBytes(state.cleanBytes)} (over the 2 MB QR Stream limit).`;
    $('cloud-perm').hidden = false;
  }
  renderSummary();
}

function renderSummary() {
  const has = state.files.length > 0;
  const firstName = has ? (state.files[0].path.includes('/') ? `${state.files[0].path.split('/')[0]}.zip` : state.files.length === 1 ? state.files[0].path : 'qr-bitz-bundle.zip') : 'Ready';
  $('ticket-name').textContent = firstName;
  $('ticket-sub').textContent = has ? `${state.files.length} ${state.files.length === 1 ? 'file' : 'files'} · ${fmtBytes(state.cleanBytes)}` : 'No files selected';
  const traySummary = $('tray-summary');
  if (traySummary) traySummary.textContent = has ? `SELECTED ITEMS (${state.files.length})` : 'SELECTED ITEMS';
  const clearBtn = $('btn-clear-files');
  if (clearBtn) clearBtn.hidden = !has;

  const list = $('file-list');
  list.innerHTML = '';
  state.files.forEach((x, idx) => {
    const li = document.createElement('li');
    li.className = 'file-row';
    li.style.cssText = 'display:flex;align-items:center;gap:10px;padding:7px 4px;';
    const nameSpan = document.createElement('span');
    nameSpan.className = 'file-row-name';
    nameSpan.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    nameSpan.textContent = x.path;
    const sizeSpan = document.createElement('span');
    sizeSpan.className = 'mono';
    sizeSpan.style.cssText = 'flex:none;font-size:12px;color:var(--mid);';
    sizeSpan.textContent = fmtBytes(x.file.size);
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'chip-remove';
    delBtn.setAttribute('aria-label', `Remove ${x.path}`);
    delBtn.textContent = '×';
    delBtn.style.cssText = 'flex:none;width:24px;height:24px;border-radius:50%;border:1px solid var(--edge);background:transparent;color:var(--ink);font-size:16px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;';
    delBtn.addEventListener('click', () => removeFileAt(idx));
    li.append(nameSpan, sizeSpan, delBtn);
    list.appendChild(li);
  });

  const skipEl = $('skip-summary');
  if (state.skipped.count > 0) {
    skipEl.textContent = `Skipped ${state.skipped.count} ${state.skipped.count === 1 ? 'file' : 'files'} (${fmtBytes(state.skipped.bytes)})${state.skipped.reasons.length ? ': ' + state.skipped.reasons.join(', ') : ''}`;
    skipEl.hidden = false;
  } else {
    skipEl.hidden = true;
  }

  const modeQr = state.mode === 'qr';
  $('seg-qr').classList.toggle('is-active', modeQr);
  $('seg-relay').classList.toggle('is-active', !modeQr);
  $('seg-qr').setAttribute('aria-pressed', String(modeQr));
  $('seg-relay').setAttribute('aria-pressed', String(!modeQr));
  $('seg-qr').disabled = has && state.cleanBytes > LIMITS.qrBytes;
  if (state.mode === 'relay') $('settings-dialog')?.open && $('settings-dialog').close();

  const streamingQr = modeQr && Boolean(state.encodeData);
  const activeCloud = !modeQr && Boolean(state.relayLink);
  // Hide the drop zone during EITHER active QR Stream OR active Cloud Transfer link so the QR & code sit right at the top.
  $('drop-zone').hidden = streamingQr || activeCloud;
  $('live-file-head').hidden = !streamingQr;
  $('live-fps-bar').hidden = !streamingQr;
  if (streamingQr) {
    $('live-file-name').textContent = state.encodeData.name;
    $('live-fps-range').value = String(state.fps);
    $('live-fps-val').textContent = `${state.fps} fps`;
  }
  const headB = $('live-file-head-b');
  if (headB) {
    headB.hidden = !activeCloud;
    if (activeCloud && $('live-file-name-b')) $('live-file-name-b').textContent = firstName;
  }
  $('open-settings-btn').hidden = !modeQr;
  $('rows-a').hidden = !modeQr;
  $('rows-b').hidden = modeQr;
  $('stage-a').hidden = !modeQr;
  $('stage-b').hidden = modeQr;
  $('primary-btn').textContent = modeQr ? (state.encodeData ? 'Again' : 'Encode stream') : (activeCloud ? 'Upload again' : 'Upload to Cloud Transfer');
  $('primary-btn').disabled = !has || state.uploading || state.pendingRelay || state.cleanBytes > LIMITS.relayBytes;
}

function handlePicked(fileList) {
  if (!fileList || !fileList.length) return;
  const reasons = skipReasons(fileList);
  const res = clean(fileList);
  state.files = res.files;
  state.skipped = { ...res.skipped, reasons };
  state.cleanBytes = res.bytes;
  state.encodeData = null;
  state.relayLink = '';
  state.shareCode = '';
  state.pendingRelay = false;
  stopCountdown();
  if ($('cloud-perm')) $('cloud-perm').hidden = true;
  if ($('share-code-box')) $('share-code-box').hidden = true;
  player.stop();
  $('empty-stage').hidden = true;
  if (!res.files.length) {
    showMsg('All selected files were skipped by the junk filter.', 'error');
    renderSummary();
    return;
  }
  const pickedMode = modeFor(res.bytes);
  if (pickedMode === 'toobig') {
    state.mode = 'relay';
    showMsg(`Cleaned size is ${fmtBytes(res.bytes)}. Limit is ${LIMITS.relayBytes / 2 ** 20} MB.`, 'error');
    renderSummary();
    return;
  }
  // If user is ALREADY on Cloud Transfer tab, stay there — never bounce them back to QR Stream!
  if (state.mode === 'relay') {
    $('mode-note').textContent = `Ready for Cloud Transfer (${fmtBytes(res.bytes)}). Toggle multi-device if needed, then click Upload.`;
    showMsg('');
    renderSummary();
    renderRelayIdle();
    return;
  }
  if (pickedMode === 'relay') {
    // Ask explicit permission before shifting over the 2 MiB QR limit to DB-backed Cloud Transfer.
    state.pendingRelay = true;
    $('cloud-perm-text').textContent = `Selected files total ${fmtBytes(res.bytes)} (over the 2 MB QR Stream limit).`;
    $('cloud-perm').hidden = false;
    $('mode-note').textContent = 'Waiting for permission to switch to Cloud Transfer (10-min limit).';
    showMsg('');
    renderSummary();
    return;
  }
  state.mode = 'qr';
  $('mode-note').textContent = `Chosen from size: ${fmtBytes(res.bytes)}. QR Stream needs no internet on the phone.`;
  showMsg('');
  renderSummary();
  runEncode();
}

function renderRelayIdle() {
  const estChunks = Math.max(1, Math.ceil(state.cleanBytes / (256 * 1024)));
  $('b-send').textContent = fmtBytes(state.cleanBytes);
  $('b-chunks').textContent = `${estChunks} × 256 KB`;
  $('b-uploaded').textContent = `0 / ${estChunks}`;
  $('b-expires').textContent = '10:00 max';
  buildStrip($('upload-strip'), Math.min(40, estChunks));
  $('link-qr-wrap').hidden = true;
  $('share-code-box').hidden = true;
  $('empty-stage-b').hidden = false;
  $('qr-label-b').classList.remove('is-live');
  $('relay-caption').textContent = 'Upload to get a 6-char share code and QR link (expires in 10 minutes).';
}

async function runEncode() {
  if (!state.files.length || state.mode !== 'qr') return;
  showMsg('Encoding stream...');
  $('primary-btn').disabled = true;
  const fd = new FormData();
  state.files.forEach(x => {
    fd.append('files', x.file, x.file.name);
    fd.append('paths', x.path);
  });
  fd.append('strip_outputs', String(state.stripOutputs));
  fd.append('block', String(state.block));
  try {
    const res = await fetch(`${API}/api/encode`, { method: 'POST', body: fd });
    if (!res.ok) {
      const txt = await res.text();
      if (res.status === 413) {
        state.mode = 'relay';
        renderSummary();
        renderRelayIdle();
      }
      throw new Error(txt || `HTTP ${res.status}`);
    }
    const data = await res.json();
    state.encodeData = data;
    $('ticket-name').textContent = data.name;
    $('row-send').textContent = fmtBytes(data.stream_bytes);
    const saved = Math.max(0, data.plain_bytes - data.stream_bytes);
    $('row-dict').textContent = data.dict_id ? `${fmtBytes(saved)} (${data.dict})` : 'Plain zlib';
    $('row-blocks').textContent = `${data.K} × ${data.block} B`;
    updateSlowWarning();
    buildStrip($('playhead'), 40);
    $('qr-player-wrap').hidden = false;
    $('empty-stage').hidden = true;
    $('qr-label-a').classList.add('is-live');
    player.setFps(state.fps);
    player.setEcc(state.ecc);
    player.setPackets(data.packets, qrTargetPx());
    showMsg(data.strip_saved > 0 ? `Stripped ${fmtBytes(data.strip_saved)} of notebook outputs.` : '');
  } catch (err) {
    showMsg(err.message || 'Could not encode files.', 'error');
  } finally {
    renderSummary();
  }
}

async function runUpload() {
  if (!state.files.length || state.uploading) return;
  state.uploading = true;
  player.stop();
  renderSummary();
  try {
    let bytes, name;
    if (state.files.length === 1 && !state.files[0].path.includes('/')) {
      name = state.files[0].path;
      bytes = new Uint8Array(await state.files[0].file.arrayBuffer());
    } else {
      showMsg('Packing uncompressed archive in browser...');
      const zip = new window.JSZip();
      for (const x of state.files) zip.file(x.path, x.file);
      const root = state.files[0].path.includes('/') ? state.files[0].path.split('/')[0] : 'qr-bitz-bundle';
      name = `${root}.zip`;
      bytes = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
    }
    const n = Math.ceil(bytes.length / (256 * 1024));
    $('b-send').textContent = fmtBytes(bytes.length);
    $('b-chunks').textContent = `${n} × 256 KB`;
    buildStrip($('upload-strip'), Math.min(40, n));
    showMsg('Encrypting and uploading chunks...');
    const res = await upload(API, bytes, name, (done, total) => {
      $('b-uploaded').textContent = `${done} / ${total}`;
      const cells = $('upload-strip').children;
      const fill = Math.round((done / total) * cells.length);
      for (let i = 0; i < cells.length; i++) cells[i].classList.toggle('is-active', i < fill);
    }, { multiUse: state.multiUse, shareCode: true });
    const url = `${location.origin}${location.pathname.replace(/[^/]*$/, '')}receive.html#${res.fragment}`;
    state.relayLink = url;
    state.shareCode = res.code || '';
    $('share-code-val').textContent = state.shareCode || '—';
    $('share-code-mode').textContent = res.multiUse
      ? 'Multi-device enabled · stays available until the 10-minute timer expires.'
      : 'Single-device · deleted immediately after 1 device downloads (or after 10 min).';
    $('share-code-box').hidden = false;
    if (res.expiresAt) startCountdown(res.expiresAt);
    $('link-qr-wrap').hidden = false;
    $('empty-stage-b').hidden = true;
    $('empty-stage').hidden = true;
    $('qr-label-b').classList.add('is-live');
    drawLinkQr($('link-qr-canvas'), url, Math.min(340, qrTargetPx()));
    $('relay-caption').textContent = 'Share the 6-character code or scan the QR link to download.';
    $('relay-url').href = url;
    showMsg(`Ready to download. Share code: ${state.shareCode}`);
  } catch (err) {
    showMsg(err.message || 'Upload failed. Try again.', 'error');
  } finally {
    state.uploading = false;
    renderSummary();
  }
}

async function readDroppedEntries(dt) {
  if (!dt.items) return dt.files;
  const out = [];
  const walk = entry => new Promise(resolve => {
    if (entry.isFile) {
      entry.file(f => {
        Object.defineProperty(f, 'webkitRelativePath', { value: entry.fullPath.replace(/^\//, ''), configurable: true });
        out.push(f);
        resolve();
      }, () => resolve());
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const readAll = () => reader.readEntries(async entries => {
        if (!entries.length) { resolve(); return; }
        for (const e of entries) await walk(e);
        readAll();
      }, () => resolve());
      readAll();
    } else resolve();
  });
  const roots = [...dt.items].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!roots.length) return dt.files;
  for (const r of roots) await walk(r);
  return out;
}

async function wakeHealth() {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(`${API}/health`);
      if (r.ok) { if (i > 0) showMsg(''); return; }
    } catch {}
    showMsg('Waking the server...');
    await new Promise(r => setTimeout(r, 1500));
  }
  showMsg('Server unreachable right now. Mode B upload requires it.', 'error');
}

function updateSettingsSummary() {
  const el = $('settings-summary-text');
  if (el) el.textContent = `${state.fps} fps · ${state.block} B · ECC ${state.ecc} · Strip ${state.stripOutputs ? 'on' : 'off'}`;
}

function init() {
  initNav();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
  const recUrl = `${location.origin}${location.pathname.replace(/[^/]*$/, '')}receive.html`;
  drawLinkQr($('receiver-qr-canvas'), recUrl, 176);

  if (!('webkitdirectory' in document.createElement('input'))) {
    $('pick-folder-btn').disabled = true;
    $('pick-folder-btn').title = 'Folder selection is not supported in this browser.';
  }

  $('pick-files-btn').addEventListener('click', () => $('file-input').click());
  $('pick-folder-btn').addEventListener('click', () => $('folder-input').click());
  $('file-input').addEventListener('change', e => handlePicked(e.target.files));
  $('folder-input').addEventListener('change', e => handlePicked(e.target.files));
  $('btn-clear-files')?.addEventListener('click', () => clearAllFiles('Selection cleared.'));
  $('change-file-btn-b')?.addEventListener('click', () => {
    state.relayLink = '';
    state.shareCode = '';
    stopCountdown();
    if ($('share-code-box')) $('share-code-box').hidden = true;
    renderRelayIdle();
    renderSummary();
    $('drop-zone').scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

    const dz = document.querySelector('#drop-zone .drop-canvas') || $('drop-zone');

  ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('is-over'); }));
  dz.addEventListener('drop', async e => handlePicked(await readDroppedEntries(e.dataTransfer)));

  $('seg-qr').addEventListener('click', () => {
    if (state.cleanBytes > LIMITS.qrBytes) return;
    state.mode = 'qr';
    renderSummary();
    if (state.files.length && !state.encodeData) runEncode();
  });
  $('seg-relay').addEventListener('click', () => {
    state.mode = 'relay';
    player.stop();
    renderSummary();
    if (state.files.length) renderRelayIdle();
  });
  $('slow-switch-btn').addEventListener('click', () => {
    state.pendingRelay = false;
    state.mode = 'relay';
    player.stop();
    renderSummary();
    renderRelayIdle();
  });

  $('cloud-perm-yes').addEventListener('click', () => {
    state.pendingRelay = false;
    state.mode = 'relay';
    $('cloud-perm').hidden = true;
    $('mode-note').textContent = `Cloud Transfer selected (${fmtBytes(state.cleanBytes)}). Expires automatically in 10 minutes.`;
    renderSummary();
    renderRelayIdle();
  });
  $('cloud-perm-no').addEventListener('click', () => {
    state.pendingRelay = false;
    state.files = [];
    state.cleanBytes = 0;
    state.skipped = { count: 0, bytes: 0, reasons: [] };
    $('cloud-perm').hidden = true;
    $('file-input').value = '';
    $('folder-input').value = '';
    $('mode-note').textContent = 'Files up to 2 MB stream over QR codes with no internet on the phone.';
    showMsg('Cancelled. Select files under 2 MB for QR Stream, or choose Cloud Transfer.');
    renderSummary();
  });
  $('multi-use-toggle').addEventListener('change', e => {
    state.multiUse = e.target.checked;
    $('multi-use-note').textContent = state.multiUse
      ? 'On = multiple devices can download until 10 min expire.'
      : 'Off = deleted right after 1 device finishes.';
  });
  $('copy-code-btn').addEventListener('click', async () => {
    if (!state.shareCode) return;
    try {
      await navigator.clipboard.writeText(state.shareCode);
      $('copy-code-btn').textContent = 'Copied';
      setTimeout(() => { $('copy-code-btn').textContent = 'Copy code'; }, 1500);
    } catch {
      showMsg(`Copy manually: ${state.shareCode}`);
    }
  });

  ['open-settings-btn', 'summary-edit-btn', 'stage-settings-btn'].forEach(id => $(id)?.addEventListener('click', openSettings));

  $('live-fps-range').addEventListener('input', e => {
    setFps(e.target.value);
  });
  $('change-file-btn').addEventListener('click', () => {
    state.encodeData = null;
    player.stop();
    $('qr-player-wrap').hidden = true;
    $('empty-stage').hidden = false;
    $('qr-label-a').classList.remove('is-live');
    $('playhead').innerHTML = '';
    $('qr-caption').textContent = 'Waiting for frames · Cover the screen for 2 seconds to test recovery';
    renderSummary();
    $('drop-zone').scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  window.addEventListener('qrbitz:settings', e => {
    const next = e.detail;
    state.fps = next.fps;
    state.block = next.block;
    state.ecc = next.ecc;
    state.stripOutputs = next.stripOutputs;
    player.setFps(state.fps);
    player.setEcc(state.ecc);
    if ($('live-fps-range')) $('live-fps-range').value = String(state.fps);
    if ($('live-fps-val')) $('live-fps-val').textContent = `${state.fps} fps`;
    updateSettingsSummary();
    updateSlowWarning();
    if ((next.reason === 'reencode' || next.reason === 'reset-reencode') && state.mode === 'qr' && state.files.length) {
      runEncode();
    }
  });

  $('primary-btn').addEventListener('click', () => {
    if (state.mode === 'qr') {
      if (state.encodeData) player.restart();
      else runEncode();
    } else runUpload();
  });
  $('toggle-rec-qr').addEventListener('click', () => { $('rec-qr-panel').hidden = !$('rec-qr-panel').hidden; });

  window.addEventListener('keydown', e => {
    const dlg = document.getElementById('settings-dialog');
    if (e.code === 'Space' && !(dlg && dlg.open) && !['INPUT', 'BUTTON'].includes(document.activeElement?.tagName) && state.mode === 'qr' && state.encodeData) {
      e.preventDefault();
      player.togglePause();
    }
  });
  window.addEventListener('resize', () => {
    if (state.encodeData) player.setSize(qrTargetPx());
  });

  updateSettingsSummary();
  renderSummary();
  wakeHealth();
}

init();
