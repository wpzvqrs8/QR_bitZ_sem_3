// Punched-card visualization: 40 columns x 8 bit rows, real hex tags in flight, and tray drop.
const COLS = 40;
const ROWS = 8;
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#$%&*+=/<>?';
const reducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const hex2 = b => b.toString(16).padStart(2, '0');

export class PunchBoard {
  constructor({ cardEl, gridEl, printsEl, trayFillEl, trayPctEl, trayNameEl, flightLayerEl }) {
    this.cardEl = cardEl;
    this.gridEl = gridEl;
    this.printsEl = printsEl;
    this.trayFillEl = trayFillEl;
    this.trayPctEl = trayPctEl;
    this.trayNameEl = trayNameEl;
    this.flightLayerEl = flightLayerEl;
    this.total = 0;
    this.doneSet = new Set();
    this.firstBytes = new Map();
    this.colEls = [];
    this.printEls = [];
    this.activeTags = 0;
    this.sourceEl = null;
    this._buildDom();
  }

  _buildDom() {
    this.printsEl.innerHTML = '';
    this.gridEl.innerHTML = '';
    this.colEls = [];
    this.printEls = [];
    for (let c = 0; c < COLS; c++) {
      const pr = document.createElement('span');
      pr.className = 'pc-print';
      pr.textContent = ' ';
      this.printsEl.appendChild(pr);
      this.printEls.push(pr);

      const col = document.createElement('div');
      col.className = 'pc-col';
      const holes = [];
      for (let r = 0; r < ROWS; r++) {
        const h = document.createElement('span');
        h.className = 'pc-hole';
        col.appendChild(h);
        holes.push(h);
      }
      this.gridEl.appendChild(col);
      this.colEls.push({ col, holes });
    }
  }

  reset(total, { name = '', sourceEl = null } = {}) {
    this.total = Math.max(1, total);
    this.sourceEl = sourceEl;
    this.doneSet.clear();
    this.firstBytes.clear();
    this.cardEl.style.transform = '';
    this.cardEl.style.opacity = '';
    this.cardEl.classList.remove('is-dropping');
    this.trayNameEl.textContent = name || 'Waiting';
    this.trayFillEl.style.transform = 'scaleY(0)';
    this.trayPctEl.textContent = '0%';
    for (let c = 0; c < COLS; c++) {
      this.printEls[c].textContent = ' ';
      this.printEls[c].classList.remove('is-done');
      for (const h of this.colEls[c].holes) {
        h.classList.remove('is-punched', 'is-visited', 'is-flash');
      }
    }
  }

  _colRange(colIdx) {
    const start = Math.floor((colIdx * this.total) / COLS);
    const end = Math.floor(((colIdx + 1) * this.total) / COLS);
    return [start, Math.max(start, end - 1), end - start];
  }

  _colFor(idx) {
    return Math.min(COLS - 1, Math.floor((idx * COLS) / this.total));
  }

  _flyTags(colIdx, bytes, staggerMs) {
    if (reducedMotion() || !this.sourceEl || !this.flightLayerEl || this.activeTags >= 18) return;
    const src = this.sourceEl.getBoundingClientRect();
    const dst = this.colEls[colIdx].col.getBoundingClientRect();
    if (!src.width || !dst.width) return;
    const count = Math.min(3, bytes.length);
    for (let t = 0; t < count; t++) {
      const tag = document.createElement('span');
      tag.className = 'fly-tag';
      tag.textContent = hex2(bytes[t]);
      const sx = src.left + src.width * (0.35 + t * 0.15);
      const sy = src.bottom - 14;
      const dx = dst.left + dst.width / 2;
      const dy = dst.top + dst.height * 0.45;
      tag.style.left = `${sx}px`;
      tag.style.top = `${sy}px`;
      this.flightLayerEl.appendChild(tag);
      this.activeTags++;
      const anim = tag.animate(
        [
          { transform: 'translate(-50%, -50%) scale(1)', opacity: 1 },
          { transform: `translate(calc(${dx - sx}px - 50%), calc(${dy - sy}px - 50%)) scale(0.75)`, opacity: 0.9 },
        ],
        { duration: 520, delay: staggerMs + t * 35, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'forwards' }
      );
      anim.onfinish = () => { tag.remove(); this.activeTags = Math.max(0, this.activeTags - 1); };
      anim.oncancel = () => { tag.remove(); this.activeTags = Math.max(0, this.activeTags - 1); };
    }
  }

  _dropChad(holeEl) {
    if (reducedMotion() || !this.flightLayerEl) return;
    const r = holeEl.getBoundingClientRect();
    const chad = document.createElement('span');
    chad.className = 'chad';
    chad.style.left = `${r.left + r.width / 2}px`;
    chad.style.top = `${r.top + r.height / 2}px`;
    this.flightLayerEl.appendChild(chad);
    const anim = chad.animate(
      [
        { transform: 'translate(-50%, -50%) scale(1)', opacity: 0.95 },
        { transform: 'translate(-50%, 26px) scale(0.65)', opacity: 0 },
      ],
      { duration: 360, easing: 'cubic-bezier(.5,0,.2,1)', fill: 'forwards' }
    );
    anim.onfinish = () => chad.remove();
    anim.oncancel = () => chad.remove();
  }

  _punch(idx, byte0, animate) {
    const c = this._colFor(idx);
    const [first, last, span] = this._colRange(c);
    const { holes } = this.colEls[c];
    const m = Math.max(1, span);
    let chadDone = false;
    for (let r = 0; r < ROWS; r++) {
      // Each bit row belongs to block first + (r % m) within the column.
      const owner = first + (r % m);
      if (owner === idx || span === 0) {
        const bit = (byte0 >> r) & 1;
        const el = holes[r];
        el.classList.add(bit ? 'is-punched' : 'is-visited');
        if (animate && bit) {
          el.classList.add('is-flash');
          setTimeout(() => el.classList.remove('is-flash'), 180);
          if (!chadDone) { this._dropChad(el); chadDone = true; }
        }
      }
    }
    let complete = span === 0;
    if (!complete) {
      complete = true;
      for (let i = first; i <= last; i++) if (!this.doneSet.has(i)) { complete = false; break; }
    }
    const pr = this.printEls[c];
    if (complete) {
      const lead = this.firstBytes.get(first) ?? byte0;
      pr.textContent = CHARS[lead % CHARS.length];
      pr.classList.add('is-done');
    } else {
      pr.textContent = '·';
    }
  }

  markSolved(idx, bytes, { staggerIndex = 0, immediate = false } = {}) {
    if (idx < 0 || idx >= this.total || this.doneSet.has(idx)) return;
    this.doneSet.add(idx);
    const byte0 = bytes && bytes.length ? bytes[0] : 0;
    this.firstBytes.set(idx, byte0);
    const pct = Math.min(100, Math.round((this.doneSet.size / this.total) * 100));
    this.trayFillEl.style.transform = `scaleY(${(this.doneSet.size / this.total).toFixed(4)})`;
    this.trayPctEl.textContent = `${pct}%`;

    const animate = !immediate && !reducedMotion();
    if (animate) {
      const delay = Math.min(staggerIndex, 6) * 140;
      this._flyTags(this._colFor(idx), bytes || new Uint8Array([byte0]), delay);
      setTimeout(() => this._punch(idx, byte0, true), Math.min(delay + 260, 700));
    } else {
      this._punch(idx, byte0, false);
    }
  }

  async dropIntoTray() {
    if (reducedMotion()) return;
    const cardRect = this.cardEl.getBoundingClientRect();
    const trayRect = this.trayFillEl.getBoundingClientRect();
    const dy = trayRect.top + trayRect.height / 2 - (cardRect.top + cardRect.height / 2);
    const anim = this.cardEl.animate(
      [
        { transform: 'translateY(0) scale(1)', opacity: 1 },
        { transform: `translateY(${Math.max(40, dy)}px) scale(0.28)`, opacity: 0.25 },
      ],
      { duration: 560, easing: 'cubic-bezier(.5,0,.2,1)', fill: 'forwards' }
    );
    await anim.finished.catch(() => {});
  }
}
