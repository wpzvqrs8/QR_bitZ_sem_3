import { initNav } from './nav.js';

initNav();

const API = window.QRBITZ_API || '';
const fmtBytes = b => b < 1024 ? `${b} B` : b < 2 ** 20 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 2 ** 20).toFixed(2)} MB`;

async function loadStats() {
  const body = document.getElementById('stats-body');
  const note = document.getElementById('stats-note');
  try {
    const res = await fetch(`${API}/api/stats`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = await res.json();
    body.innerHTML = '';
    if (!rows.length) {
      note.textContent = 'No completed transfers recorded yet.';
      return;
    }
    rows.forEach(r => {
      const tr = document.createElement('tr');
      [r.day, r.mode === 'qr' ? 'QR stream' : 'Network relay', String(r.transfers), fmtBytes(r.bytes)].forEach((val, idx) => {
        const td = document.createElement('td');
        td.textContent = val;
        if (idx !== 1) td.className = 'mono';
        tr.appendChild(td);
      });
      body.appendChild(tr);
    });
    note.textContent = `Showing ${rows.length} daily counter ${rows.length === 1 ? 'row' : 'rows'}. No filenames, keys, or IP addresses exist in this table.`;
  } catch {
    note.textContent = 'Could not load anonymous counters right now.';
  }
}

loadStats();
