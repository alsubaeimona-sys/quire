// Quire offline cache. Bump VERSION whenever index.html changes.
const VERSION = 'quire-v48';
const SHELL = ['./', 'index.html', 'config.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png', 'pdf.min.js', 'pdf.worker.min.js', 'tts-worker.js', 'kokoro.web.js', 'tts-fast.js', 'ort/ort.wasm.min.mjs', 'ort/ort-wasm-simd-threaded.mjs'];
const EXTRA = [
  'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700&family=Figtree:wght@400;500;600&display=swap'
];
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await c.addAll(SHELL.map(u => new Request(u, {cache: 'reload'})));   // always the newest files, never the browser's own 10-minute-old copy
    await Promise.all(EXTRA.map(u => fetch(u, {mode: 'no-cors'}).then(r => c.put(u, r)).catch(() => {})));
    self.skipWaiting();
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION && k.startsWith('quire-')) await caches.delete(k);   // leave the voice model's own cache alone
    await self.clients.claim();
  })());
});
// Answer from the saved copy first so the app opens with no internet; refresh the saved copy in the background.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const mine = url.origin === location.origin;
  const asset = /cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com/.test(url.hostname);
  if (!mine && !asset) return;
  e.respondWith((async () => {
    const c = await caches.open(mine && /\/ort\//.test(url.pathname) ? 'voice-runtime' : VERSION);   // the speech engine (14 MB) is kept across app updates
    const hit = await c.match(req, {ignoreSearch: mine});
    const net = fetch(mine ? new Request(req.url, {cache: 'no-cache'}) : req).then(r => { if (r && (r.ok || r.type === 'opaque')) c.put(req, r.clone()); return r; }).catch(() => null);
    return hit || (await net) || new Response('Offline', {status: 503});
  })());
});
