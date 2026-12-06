/* NovaPlayer service worker: caches the app so it opens offline. Videos themselves are never cached. */
const CACHE = 'novaplayer-v3';
const SHELL = [
  './', 'index.html', 'style.css', 'manifest.json',
  'js/core.js', 'js/library.js', 'js/streaming.js', 'js/chapters.js', 'js/bookmarks.js',
  'js/subtitles.js', 'js/audio.js', 'js/export.js', 'js/together.js', 'js/theme.js', 'js/pwa.js', 'js/compat.js',
  'vendor/ffmpeg/index.js', 'vendor/ffmpeg/classes.js', 'vendor/ffmpeg/const.js', 'vendor/ffmpeg/errors.js',
  'vendor/ffmpeg/types.js', 'vendor/ffmpeg/utils.js', 'vendor/ffmpeg/worker.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
];
const LIBS = [
  'https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js',
  'https://cdn.jsdelivr.net/npm/dashjs@4.7.4/dist/dash.all.min.js',
  'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js',
  // The converter: cached after first use so it also works offline.
  'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core.js',
  'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core.wasm',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === location.origin;
  if (!sameOrigin && !LIBS.includes(req.url)) return; // never touch videos or other sites

  // App files: network first (so updates arrive), falling back to the cache offline.
  // Pinned libraries: cache first, since their URLs never change.
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (!sameOrigin) {
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    }
    try {
      const res = await fetch(req);
      if (res.ok && !/\.(mp4|webm|mkv|mov|m4v|mp3)$/i.test(url.pathname)) cache.put(req, res.clone());
      return res;
    } catch {
      return (await cache.match(req, { ignoreSearch: true })) || (await cache.match('index.html'));
    }
  })());
});
