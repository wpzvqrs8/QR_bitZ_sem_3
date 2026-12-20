/* Off-main-thread jsQR fallback worker so scanning never stalls UI animations. */
importScripts('../vendor/jsQR.min.js');

self.onmessage = e => {
  const { buffer, width, height } = e.data;
  const code = self.jsQR(new Uint8ClampedArray(buffer), width, height, { inversionAttempts: 'dontInvert' });
  if (!code) {
    self.postMessage(null);
    return;
  }
  const l = code.location;
  self.postMessage({
    text: code.data,
    corners: [l.topLeftCorner, l.topRightCorner, l.bottomRightCorner, l.bottomLeftCorner],
  });
};
