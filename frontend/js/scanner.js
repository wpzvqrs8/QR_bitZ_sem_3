// Camera scanner: hardware BarcodeDetector when available, otherwise jsQR inside a Web Worker.
export async function startScanner(video, { onResult, onMiss, onStatus } = {}) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('Camera access is not supported in this browser. Open this page over HTTPS or localhost.');
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'environment', width: { ideal: 1280 } },
    audio: false,
  });
  video.srcObject = stream;
  await video.play();

  let detector = null;
  if ('BarcodeDetector' in window) {
    try {
      const fmts = await window.BarcodeDetector.getSupportedFormats();
      if (fmts.includes('qr_code')) detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    } catch {}
  }

  let worker = null;
  let workerBusy = false;
  const off = document.createElement('canvas');
  const ctx = off.getContext('2d', { willReadFrequently: true });
  let active = true;
  let lastText = '';
  let lastAt = 0;

  if (!detector) {
    worker = new Worker('./js/scan.worker.js');
    worker.onmessage = e => {
      workerBusy = false;
      if (!active) return;
      handle(e.data);
    };
  }

  onStatus?.(detector ? 'detector' : 'worker');

  const emitHint = corners => {
    if (!corners || corners.length < 4) return '';
    const dx = corners[1].x - corners[0].x;
    const dy = corners[1].y - corners[0].y;
    const span = Math.hypot(dx, dy);
    const ref = off.width || video.videoWidth || 640;
    return span / ref < 0.28 ? 'Move closer.' : '';
  };

  const handle = hit => {
    if (!hit || !hit.text) {
      onMiss?.();
      return;
    }
    const now = performance.now();
    // Skip exact back-to-back duplicate reads of the same QR frame within 80 ms.
    if (hit.text === lastText && now - lastAt < 80) return;
    lastText = hit.text;
    lastAt = now;
    onResult?.({ text: hit.text, corners: hit.corners, hint: emitHint(hit.corners) });
  };

  const tick = async () => {
    if (!active) return;
    if (video.readyState >= 2 && video.videoWidth > 0) {
      if (detector) {
        try {
          const found = await detector.detect(video);
          if (found.length) handle({ text: found[0].rawValue, corners: found[0].cornerPoints });
          else onMiss?.();
        } catch {
          onMiss?.();
        }
      } else if (worker && !workerBusy) {
        const w = Math.min(720, video.videoWidth);
        const h = Math.round(video.videoHeight * (w / video.videoWidth));
        if (off.width !== w || off.height !== h) { off.width = w; off.height = h; }
        ctx.drawImage(video, 0, 0, w, h);
        const img = ctx.getImageData(0, 0, w, h);
        workerBusy = true;
        worker.postMessage({ buffer: img.data.buffer, width: w, height: h }, [img.data.buffer]);
      }
    }
    if (active) setTimeout(tick, 45);
  };
  tick();

  return {
    stop() {
      active = false;
      if (worker) worker.terminate();
      stream.getTracks().forEach(t => t.stop());
      video.srcObject = null;
    },
  };
}
