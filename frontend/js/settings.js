// Shared settings dialog (Theme + QR stream parameters), persisted safely in localStorage.
import { applyTheme, getTheme } from './theme.js';

const KEY = 'qrbitz-settings';
export const DEFAULTS = { fps: 10, block: 300, ecc: 'L', stripOutputs: true };

export function getSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    return {
      fps: Number.isFinite(raw.fps) ? Math.min(20, Math.max(4, Math.round(raw.fps))) : DEFAULTS.fps,
      block: Number.isFinite(raw.block) ? Math.min(500, Math.max(150, Math.round(raw.block))) : DEFAULTS.block,
      ecc: raw.ecc === 'M' ? 'M' : 'L',
      stripOutputs: typeof raw.stripOutputs === 'boolean' ? raw.stripOutputs : DEFAULTS.stripOutputs,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function saveSettings(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {}
}

function emit(detail) {
  window.dispatchEvent(new CustomEvent('qrbitz:settings', { detail }));
}

export function mountSettingsDialog() {
  let dialog = document.getElementById('settings-dialog');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'settings-dialog';
    dialog.className = 'settings-dialog';
    dialog.setAttribute('aria-labelledby', 'settings-title');
    dialog.innerHTML = `
      <div class="settings-sheet">
        <div class="settings-head">
          <div>
            <h2 id="settings-title" class="settings-title">Settings</h2>
            <p class="settings-sub">Appearance and QR stream parameters.</p>
          </div>
          <button id="close-settings-btn" class="neu-btn" type="button" aria-label="Close settings">Close</button>
        </div>

        <div class="control-group neu-inset">
          <div class="control-head"><span>Appearance</span></div>
          <div class="seg neu" role="group" aria-label="Color theme">
            <button id="theme-light-btn" type="button">Light</button>
            <button id="theme-dark-btn" type="button">Dark</button>
          </div>
        </div>

        <div class="control-group neu-inset">
          <div class="control-head">
            <label for="fps-range">Frame speed</label>
            <span id="fps-val" class="mono">10 fps</span>
          </div>
          <input id="fps-range" type="range" min="4" max="20" step="1" value="10">
          <p class="control-note">Applies immediately while streaming. Lower speed helps older cameras.</p>
        </div>

        <div class="control-group neu-inset">
          <div class="control-head">
            <label for="block-range">Block size</label>
            <span id="block-val" class="mono">300 B</span>
          </div>
          <input id="block-range" type="range" min="150" max="500" step="10" value="300">
          <p class="control-note">Larger blocks send fewer frames but make each QR denser. Re-encodes on change.</p>
        </div>

        <div class="control-group neu-inset">
          <div class="control-head"><span>Error correction</span></div>
          <div class="seg neu" role="group" aria-label="QR error correction">
            <button id="ecc-l" type="button">L (denser)</button>
            <button id="ecc-m" type="button">M (sturdy)</button>
          </div>
        </div>

        <div class="control-group neu-inset">
          <label class="switch-row" for="strip-toggle">
            <span>Strip notebook outputs (.ipynb)</span>
            <input id="strip-toggle" type="checkbox">
            <span class="switch-ui" aria-hidden="true"></span>
          </label>
          <p class="control-note">Clears cell outputs and widget metadata before compressing.</p>
        </div>

        <div class="settings-foot">
          <button id="reset-settings-btn" class="link" type="button">Reset defaults</button>
          <button id="done-settings-btn" class="btn" type="button">Done</button>
        </div>
      </div>`;
    document.body.appendChild(dialog);
  }

  const $ = id => document.getElementById(id);
  const state = getSettings();

  const syncThemeUi = t => {
    $('theme-light-btn').classList.toggle('is-active', t === 'light');
    $('theme-dark-btn').classList.toggle('is-active', t === 'dark');
    $('theme-light-btn').setAttribute('aria-pressed', String(t === 'light'));
    $('theme-dark-btn').setAttribute('aria-pressed', String(t === 'dark'));
  };

  const syncQrUi = () => {
    $('fps-range').value = String(state.fps);
    $('fps-val').textContent = `${state.fps} fps`;
    $('block-range').value = String(state.block);
    $('block-val').textContent = `${state.block} B`;
    $('ecc-l').classList.toggle('is-active', state.ecc === 'L');
    $('ecc-m').classList.toggle('is-active', state.ecc === 'M');
    $('strip-toggle').checked = state.stripOutputs;
  };

  syncThemeUi(applyTheme(getTheme()));
  syncQrUi();

  $('theme-light-btn').addEventListener('click', () => syncThemeUi(applyTheme('light')));
  $('theme-dark-btn').addEventListener('click', () => syncThemeUi(applyTheme('dark')));

  $('close-settings-btn').addEventListener('click', () => dialog.close());
  $('done-settings-btn').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });

  $('fps-range').addEventListener('input', e => {
    state.fps = Number(e.target.value);
    saveSettings(state);
    syncQrUi();
    emit({ ...state, reason: 'fps' });
  });
  $('block-range').addEventListener('input', e => {
    state.block = Number(e.target.value);
    saveSettings(state);
    syncQrUi();
    emit({ ...state, reason: 'block-input' });
  });
  $('block-range').addEventListener('change', () => emit({ ...state, reason: 'reencode' }));
  $('ecc-l').addEventListener('click', () => {
    state.ecc = 'L';
    saveSettings(state);
    syncQrUi();
    emit({ ...state, reason: 'ecc' });
  });
  $('ecc-m').addEventListener('click', () => {
    state.ecc = 'M';
    saveSettings(state);
    syncQrUi();
    emit({ ...state, reason: 'ecc' });
  });
  $('strip-toggle').addEventListener('change', e => {
    state.stripOutputs = e.target.checked;
    saveSettings(state);
    syncQrUi();
    emit({ ...state, reason: 'reencode' });
  });
  $('reset-settings-btn').addEventListener('click', () => {
    const needReencode = state.block !== DEFAULTS.block || state.stripOutputs !== DEFAULTS.stripOutputs;
    Object.assign(state, DEFAULTS);
    saveSettings(state);
    syncQrUi();
    emit({ ...state, reason: needReencode ? 'reset-reencode' : 'reset' });
  });

  return dialog;
}

export function setFps(fps) {
  const next = getSettings();
  next.fps = Math.min(20, Math.max(4, Math.round(Number(fps) || 10)));
  saveSettings(next);
  const r = document.getElementById('fps-range');
  const v = document.getElementById('fps-val');
  if (r) r.value = String(next.fps);
  if (v) v.textContent = `${next.fps} fps`;
  emit({ ...next, reason: 'fps' });
}

export function openSettings() {
  const dialog = document.getElementById('settings-dialog');
  if (dialog && !dialog.open) dialog.showModal();
}
