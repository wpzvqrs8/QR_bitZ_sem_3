// Service worker: full offline PWA shell + Mode A dicts, vendor libs, fonts, logos, and icons.
const CACHE = 'qrbitz-v11';
const ASSETS = [
  './',
  './index.html',
  './receive.html',
  './about.html',
  './protocol.html',
  './privacy.html',
  './manifest.webmanifest',
  './config.js',
  './bubbles.js',
  './css/app.css',
  './css/theme.css',
  './assets/benchmark.png',
  './assets/icons/favicon-64.png',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/logos/python.svg',
  './assets/logos/javascript.svg',
  './assets/logos/typescript.svg',
  './assets/logos/html5.svg',
  './assets/logos/css3.svg',
  './assets/logos/java.svg',
  './assets/logos/cplusplus.svg',
  './assets/logos/react.svg',
  './assets/logos/nodejs.svg',
  './assets/logos/git.svg',
  './assets/logos/github.svg',
  './assets/logos/fastapi.svg',
  './assets/logos/sqlite.svg',
  './assets/logos/vscode.svg',
  './assets/logos/docker.svg',
  './assets/logos/mongodb.svg',
  './assets/logos/express.svg',
  './assets/logos/bash.svg',
  './js/theme.js',
  './js/settings.js',
  './js/bg3d.js',
  './js/nav.js',
  './js/privacy.js',
  './js/protocol.js',
  './js/filter.js',
  './js/qrplayer.js',
  './js/relay.js',
  './js/cache.js',
  './js/scanner.js',
  './js/scan.worker.js',
  './js/board.js',
  './js/sender.js',
  './js/receiver.js',
  './js/receiver-modal.js',
  './vendor/qrcode.min.js',
  './vendor/jsQR.min.js',
  './vendor/pako.min.js',
  './vendor/jszip.min.js',
  './fonts/archivo-latin.woff2',
  './fonts/ibm-plex-mono-400.woff2',
  './fonts/ibm-plex-mono-500.woff2',
  './fonts/ibm-plex-mono-600.woff2',
  './dicts/dict-web.bin',
  './dicts/dict-py.bin',
  './dicts/dict-java.bin',
  './dicts/dict-mern.bin',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(c => Promise.allSettled(ASSETS.map(a => c.add(a)))).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.pathname.startsWith('/api/') || url.pathname === '/health') return;
  const isStaticAsset = /\/(vendor|fonts|dicts|assets)\//.test(url.pathname);
  if (isStaticAsset) {
    event.respondWith(
      caches.match(event.request).then(cached => cached || fetch(event.request).then(res => {
        if (res.ok && url.origin === self.location.origin) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(event.request, copy));
        }
        return res;
      }).catch(() => cached))
    );
    return;
  }
  // Network-first for HTML/CSS/JS; falls back cleanly to offline cache (or index.html on navigation).
  event.respondWith(
    fetch(event.request).then(res => {
      if (res.ok && url.origin === self.location.origin) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(event.request, copy));
      }
      return res;
    }).catch(() => caches.match(event.request).then(cached => cached || (event.request.mode === 'navigate' ? caches.match('./index.html') : undefined)))
  );
});
