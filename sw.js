/* NovaPlayer service worker: caches the app so it opens offline. Videos themselves are never cached. */
const VERSION = '3.2.0'; // updated by tools/release.mjs; a new value makes browsers install the new version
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
  // 'reload' skips the browser's HTTP cache, so a new version never installs stale files.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      // Only NovaPlayer's own older app caches: other apps on the same site keep theirs.
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('novaplayer-app-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// The page asks a freshly installed version to take over right away.
self.addEventListener('message', (e) => {
  if (e.data?.type === 'SKIP_WAITING') self.skipWaiting();
  if (e.data?.type === 'GET_VERSION') e.source?.postMessage({ type: 'VERSION', version: VERSION });
});

// Videos, audio, stream segments and subtitles are never kept, wherever they are served from.
const MEDIA = /\.(mp4|m4v|m4s|m4a|webm|mkv|mov|avi|wmv|flv|ts|m2ts|mpg|mpeg|3gp|ogv|mp3|aac|ac3|flac|wav|ogg|opus|m3u8|mpd|srt|vtt|ass|ssa|sbv)$/i;
const isMedia = (url, res) => MEDIA.test(url.pathname) || /^(video|audio)\//.test(res.headers.get('content-type') || '');

// Only the app itself is kept for offline use: the page and the files listed in SHELL.
const SHELL_URLS = new Set(SHELL.map((u) => new URL(u, self.registration.scope).href));
const isShell = (req, url) => req.mode === 'navigate' || SHELL_URLS.has(url.origin + url.pathname);

let appCache = null, libCache = null;
const openApp = () => appCache || (appCache = caches.open(CACHE));
const openLibs = () => libCache || (libCache = caches.open(LIB_CACHE));

// Same file as the saved copy? Then there is nothing to write (most page loads change nothing).
const unchanged = (old, res) => {
  const tag = res.headers.get('etag'), mod = res.headers.get('last-modified');
  return !!(tag || mod) && tag === old.headers.get('etag') && mod === old.headers.get('last-modified') &&
    res.headers.get('content-length') === old.headers.get('content-length');
};
async function remember(req, copy) {
  try {
    const cache = await openApp();
    const old = await cache.match(req);
    if (old && unchanged(old, copy)) { if (copy.body) copy.body.cancel().catch(() => {}); return; }
    await cache.put(req, copy);
  } catch { /* storage full or unavailable: the app still works online */ }
}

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
      const libs = await openLibs();
      const hit = await libs.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) e.waitUntil(libs.put(req, res.clone()).catch(() => {}));
      return res;
    }
    try {
      // Revalidate with the server so a new release is picked up immediately, not after the HTTP cache expires.
      const res = req.mode === 'navigate'
        ? await fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' })
        : await fetch(req, { cache: 'no-cache' });
      // The page gets its answer straight away; the saved copy is refreshed afterwards, and only if it changed.
      if (res.ok && isShell(req, url) && !isMedia(url, res)) e.waitUntil(remember(req, res.clone()));
      return res;
    } catch (err) {
      const cache = await openApp();
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      // Offline, the page itself falls back to the app; any other missing file is simply a failed request.
      if (req.mode === 'navigate') { const page = await cache.match('index.html'); if (page) return page; }
      throw err;
    }
  })());
});
