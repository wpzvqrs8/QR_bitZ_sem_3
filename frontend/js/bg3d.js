// Real official language & software SVG logos floating and rotating in 3D space.
const LOGOS = [
  'python', 'javascript', 'typescript', 'html5', 'css3', 'java',
  'cplusplus', 'react', 'nodejs', 'git', 'github', 'fastapi',
  'sqlite', 'vscode', 'docker', 'mongodb', 'express', 'bash',
];

const DARK_LOGOS = new Set(['github', 'express', 'bash']);

// 26 balanced positions spanning margins and open background space (higher volume, calm opacity).
const SLOTS = [
  { x: 4,  y: 11, s: 56, d: 26, rx: 0.8, ry: 0.5, rz: 0.2 },
  { x: 16, y: 17, s: 40, d: 22, rx: 0.3, ry: 0.9, rz: 0.4 },
  { x: 31, y: 8,  s: 42, d: 30, rx: 0.6, ry: 0.3, rz: 0.8 },
  { x: 49, y: 12, s: 38, d: 24, rx: 0.9, ry: 0.4, rz: 0.3 },
  { x: 67, y: 9,  s: 46, d: 28, rx: 0.2, ry: 0.8, rz: 0.6 },
  { x: 83, y: 16, s: 42, d: 23, rx: 0.7, ry: 0.5, rz: 0.3 },
  { x: 94, y: 12, s: 60, d: 31, rx: 0.4, ry: 0.9, rz: 0.5 },
  { x: 6,  y: 34, s: 48, d: 29, rx: 0.5, ry: 0.2, rz: 0.9 },
  { x: 21, y: 39, s: 36, d: 21, rx: 0.8, ry: 0.7, rz: 0.2 },
  { x: 41, y: 32, s: 42, d: 33, rx: 0.3, ry: 0.6, rz: 0.7 },
  { x: 60, y: 36, s: 38, d: 25, rx: 0.9, ry: 0.3, rz: 0.5 },
  { x: 78, y: 31, s: 44, d: 27, rx: 0.4, ry: 0.8, rz: 0.4 },
  { x: 93, y: 38, s: 54, d: 32, rx: 0.6, ry: 0.5, rz: 0.8 },
  { x: 3,  y: 57, s: 52, d: 24, rx: 0.2, ry: 0.7, rz: 0.6 },
  { x: 18, y: 63, s: 44, d: 30, rx: 0.7, ry: 0.4, rz: 0.3 },
  { x: 36, y: 58, s: 36, d: 22, rx: 0.5, ry: 0.9, rz: 0.4 },
  { x: 54, y: 62, s: 42, d: 28, rx: 0.8, ry: 0.2, rz: 0.7 },
  { x: 72, y: 56, s: 46, d: 26, rx: 0.3, ry: 0.8, rz: 0.5 },
  { x: 90, y: 61, s: 58, d: 34, rx: 0.6, ry: 0.6, rz: 0.2 },
  { x: 7,  y: 82, s: 64, d: 35, rx: 0.9, ry: 0.4, rz: 0.3 },
  { x: 24, y: 86, s: 44, d: 23, rx: 0.4, ry: 0.7, rz: 0.8 },
  { x: 40, y: 83, s: 40, d: 29, rx: 0.7, ry: 0.3, rz: 0.6 },
  { x: 56, y: 88, s: 48, d: 25, rx: 0.2, ry: 0.9, rz: 0.4 },
  { x: 74, y: 84, s: 46, d: 31, rx: 0.8, ry: 0.5, rz: 0.7 },
  { x: 89, y: 85, s: 54, d: 27, rx: 0.5, ry: 0.8, rz: 0.2 },
  { x: 96, y: 74, s: 38, d: 24, rx: 0.3, ry: 0.5, rz: 0.9 },
];

export function mountBg3d() {
  if (document.querySelector('.bg-3d')) return;
  const layer = document.createElement('div');
  layer.className = 'bg-3d';
  layer.setAttribute('aria-hidden', 'true');
  SLOTS.forEach((slot, i) => {
    const name = LOGOS[i % LOGOS.length];
    const wrap = document.createElement('div');
    wrap.className = 'float-icon' + (DARK_LOGOS.has(name) ? ' is-mono-dark' : '');
    wrap.style.left = `${slot.x}%`;
    wrap.style.top = `${slot.y}%`;
    wrap.style.width = `${slot.s}px`;
    wrap.style.height = `${slot.s}px`;
    wrap.style.setProperty('--dur', `${slot.d}s`);
    wrap.style.setProperty('--delay', `${-(i * 2.1)}s`);
    wrap.style.setProperty('--rx', String(slot.rx));
    wrap.style.setProperty('--ry', String(slot.ry));
    wrap.style.setProperty('--rz', String(slot.rz));
    const img = document.createElement('img');
    img.src = `./assets/logos/${name}.svg`;
    img.alt = '';
    img.draggable = false;
    img.loading = 'eager';
    wrap.appendChild(img);
    layer.appendChild(wrap);
  });
  document.body.prepend(layer);
}
