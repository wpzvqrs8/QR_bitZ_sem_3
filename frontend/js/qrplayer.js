// Draws pure black-on-pure-white QR frames with integer module scaling and a 4-module quiet zone.
const QUIET = 4;

export function drawQr(canvas, text, { ecc = 'L', mode = 'Alphanumeric', targetPx = 480 } = {}) {
  const qr = window.qrcode(0, ecc);
  qr.addData(text, mode);
  qr.make();
  const count = qr.getModuleCount();
  const total = count + QUIET * 2;
  const cell = Math.max(2, Math.floor(targetPx / total)); // integer pixels prevent sub-pixel blur
  const size = total * cell;
  if (canvas.width !== size || canvas.height !== size) {
    canvas.width = size;
    canvas.height = size;
  }
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#000000';
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) ctx.fillRect((c + QUIET) * cell, (r + QUIET) * cell, cell, cell);
    }
  }
  return { count, cell, size };
}

export function drawLinkQr(canvas, url, targetPx = 360) {
  return drawQr(canvas, url, { ecc: 'M', mode: 'Byte', targetPx });
}

export function createPlayer(canvas, { onFrame = () => {}, onState = () => {} } = {}) {
  let packets = [];
  let fps = 10;
  let ecc = 'L';
  let idx = 0;
  let loops = 0;
  let paused = false;
  let raf = 0;
  let last = 0;
  let acc = 0;
  let targetPx = 480;

  const paint = () => {
    if (!packets.length) return;
    drawQr(canvas, packets[idx], { ecc, mode: 'Alphanumeric', targetPx });
    onFrame(idx, loops, packets.length);
  };

  const tick = now => {
    raf = requestAnimationFrame(tick);
    if (paused || document.hidden || !packets.length) { last = now; return; }
    const dt = Math.min(250, now - (last || now));
    last = now;
    acc += dt;
    const step = 1000 / Math.max(1, fps);
    if (acc >= step) {
      acc %= step;
      idx++;
      if (idx >= packets.length) { idx = 0; loops++; }
      paint();
    }
  };

  document.addEventListener('visibilitychange', () => {
    last = performance.now();
    onState({ paused: paused || document.hidden });
  });

  return {
    start() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } },
    stop() { if (raf) { cancelAnimationFrame(raf); raf = 0; } },
    setPackets(list, nextTargetPx) {
      packets = list || [];
      if (nextTargetPx) targetPx = nextTargetPx;
      idx = 0; loops = 0; acc = 0;
      paint();
      this.start();
    },
    setFps(val) { fps = Number(val) || 10; },
    setEcc(val) { ecc = val === 'M' ? 'M' : 'L'; paint(); },
    setSize(px) { targetPx = px; paint(); },
    restart() { idx = 0; loops = 0; acc = 0; paused = false; paint(); onState({ paused }); },
    togglePause() { paused = !paused; last = performance.now(); onState({ paused }); return paused; },
    get paused() { return paused; },
  };
}
