/* NovaPlayer service worker: caches the app so it opens offline. Videos themselves are never cached. */
const VERSION = '3.1.0'; // updated by tools/release.mjs; a new value makes browsers install the new version
const CACHE = 'novaplayer-app-' + VERSION;
const LIB_CACHE = 'novaplayer-libs'; // pinned libraries + converter: kept across updates (no 32 MB re-download)
const SHELL = [
  './', 'index.html', 'style.css', 'manifest.json',
  'js/version.js', 'js/updater.js', 'js/core.js', 'js/library.js', 'js/streaming.js', 'js/chapters.js', 'js/bookmarks.js',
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
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== LIB_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// The page asks a freshly installed version to take over right away.
self.addEventListener('message', (e) => {
  if (e.data?.type === 'SKIP_WAITING') self.skipWaiting();
  if (e.data?.type === 'GET_VERSION') e.source?.postMessage({ type: 'VERSION', version: VERSION });
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === location.origin;
  if (!sameOrigin && !LIBS.includes(req.url)) return; // never touch videos or other sites
  if (sameOrigin && url.pathname.endsWith('/version.json')) return; // update checks always go to the network

  // App files: network first (so updates arrive), falling back to the cache offline.
  // Pinned libraries: cache first, since their URLs never change.
  e.respondWith((async () => {
    if (!sameOrigin) {
      const libs = await caches.open(LIB_CACHE);
      const hit = await libs.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) libs.put(req, res.clone());
      return res;
    }
    const cache = await caches.open(CACHE);
    try {
      // Revalidate with the server so a new release is picked up immediately, not after the HTTP cache expires.
      const res = req.mode === 'navigate'
        ? await fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' })
        : await fetch(req, { cache: 'no-cache' });
      if (res.ok && !/\.(mp4|webm|mkv|mov|m4v|mp3)$/i.test(url.pathname)) cache.put(req, res.clone());
      return res;
    } catch {
      return (await cache.match(req, { ignoreSearch: true })) || (await cache.match('index.html'));
    }
  })());
});
