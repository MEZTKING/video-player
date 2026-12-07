/* Saved playlists: remembers local files between visits (IndexedDB), plus playlist import/export. */
(() => {
  'use strict';
  const { ui, osd, download, on } = Nova;

  /* ---------- tiny IndexedDB wrapper ---------- */
  let dbp;
  const db = () => dbp ||= new Promise((res, rej) => {
    const req = indexedDB.open('novaplayer', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
  const tx = async (mode, fn) => {
    const d = await db();
    return new Promise((res, rej) => {
      const t = d.transaction('files', mode);
      const r = fn(t.objectStore('files'));
      t.oncomplete = () => res(r?.result);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  };
  const idbGet = (k) => tx('readonly', (s) => s.get(k));
  const idbPut = (k, v) => tx('readwrite', (s) => s.put(v, k));
  const idbDel = (k) => tx('readwrite', (s) => s.delete(k));

  // Browsers without file handles (Firefox, Safari) get a copy of small files instead.
  const MAX_BLOB = 400 * 1024 * 1024;
  const inFrame = (() => { try { return window.self !== window.top; } catch { return true; } })();
  const hasPicker = 'showOpenFilePicker' in window && !inFrame;

  /* ---------- remember files as they are added ---------- */
  on('filesadded', async (added, handlesPromise) => {
    let handles = [];
    try { handles = (await handlesPromise) || []; } catch { /* no handles */ }
    for (const { item, file } of added) {
      const handle = handles.find((h) => h && h.kind === 'file' && h.name === file.name);
      try {
        if (handle) await idbPut(item.key, { handle });
        else if (file.size <= MAX_BLOB) await idbPut(item.key, { blob: file });
      } catch (err) { console.warn('[Nova] could not remember file', err); }
    }
  });
  on('itemremoved', (item) => { if (item.type === 'file') idbDel(item.key).catch(() => {}); });

  /* ---------- restore files on later visits ---------- */
  Nova.resolvers.push(async (item, interactive) => {
    if (item.type !== 'file') return null;
    const rec = await idbGet(item.key).catch(() => null);
    if (!rec) return null;
    if (rec.blob) return URL.createObjectURL(rec.blob);
    if (rec.handle) {
      let perm = await rec.handle.queryPermission({ mode: 'read' });
      if (perm !== 'granted' && interactive) perm = await rec.handle.requestPermission({ mode: 'read' });
      if (perm !== 'granted') return null;
      return URL.createObjectURL(await rec.handle.getFile());
    }
    return null;
  });

  /* ---------- native file picker & drop handles (Chromium) ---------- */
  if (hasPicker) {
    Nova.pickFiles = async () => {
      let handles;
      try {
        handles = await window.showOpenFilePicker({
          multiple: true,
          types: [{
            description: 'Video, audio & subtitles',
            accept: {
              'video/*': ['.mkv', '.mp4', '.m4v', '.webm', '.mov', '.avi', '.wmv', '.flv', '.ts', '.m2ts', '.mts', '.3gp', '.mpg', '.mpeg', '.vob', '.ogv', '.rm', '.rmvb', '.asf', '.divx', '.f4v', '.mxf'],
              'audio/*': ['.mp3', '.m4a', '.aac', '.flac', '.wav', '.ogg', '.opus', '.wma', '.ac3', '.dts', '.ape', '.mka'],
              'text/plain': ['.srt', '.vtt', '.ass', '.ssa', '.sbv'],
            },
          }],
        });
      } catch (err) {
        if (err.name === 'AbortError') return; // user cancelled
        throw err;
      }
      const files = await Promise.all(handles.map((h) => h.getFile()));
      Nova.addFiles(files, Promise.resolve(handles));
    };
  }
  if (typeof DataTransferItem !== 'undefined' && DataTransferItem.prototype.getAsFileSystemHandle && !inFrame) {
    Nova.handlesFromDrop = (dt) => Promise.all([...dt.items].filter((i) => i.kind === 'file').map((i) => i.getAsFileSystemHandle()));
  }

  // Files opened via the OS ("Open with NovaPlayer") when installed as an app.
  if ('launchQueue' in window) {
    window.launchQueue.setConsumer(async (params) => {
      if (!params.files?.length) return;
      const files = await Promise.all(params.files.map((h) => h.getFile()));
      Nova.addFiles(files, Promise.resolve(params.files));
    });
  }

  /* ---------- import / export ---------- */
  const stamp = () => new Date().toISOString().slice(0, 10);
  ui.exportJsonBtn.addEventListener('click', () => {
    // A converted item plays from a temporary address: export the link it came from.
    const items = Nova.playlist.map(({ name, src, originalSrc, type, stream, duration }) =>
      ({ name, type, stream, duration: isFinite(duration) ? duration : undefined, src: type === 'url' ? (originalSrc || src) : undefined }));
    if (!items.length) { osd('Playlist is empty'); return; }
    download(new Blob([JSON.stringify({ app: 'NovaPlayer', version: 2, items }, null, 2)], { type: 'application/json' }), `playlist-${stamp()}.json`);
    osd('Playlist exported');
  });
  ui.exportM3uBtn.addEventListener('click', () => {
    if (!Nova.playlist.length) { osd('Playlist is empty'); return; }
    const lines = ['#EXTM3U'];
    for (const it of Nova.playlist) {
      lines.push(`#EXTINF:${isFinite(it.duration) ? Math.round(it.duration) : -1},${it.name}`);
      lines.push(it.type === 'url' ? (it.originalSrc || it.src) : it.name);
    }
    download(new Blob([lines.join('\n') + '\n'], { type: 'audio/x-mpegurl' }), `playlist-${stamp()}.m3u`);
    osd('Playlist exported' + (Nova.playlist.some((i) => i.type === 'file') ? ' (local files listed by name)' : ''));
  });

  ui.importPlBtn.addEventListener('click', () => ui.importPlInput.click());
  ui.importPlInput.addEventListener('change', async () => {
    const f = ui.importPlInput.files[0];
    ui.importPlInput.value = '';
    if (!f) return;
    const text = await f.text();
    const entries = [];
    let localNames = 0;
    const isUrl = (s) => /^https?:\/\//i.test(s);
    try {
      if (/^\s*[{[]/.test(text)) {
        const data = JSON.parse(text);
        for (const it of (Array.isArray(data) ? data : data.items || [])) {
          const src = typeof it === 'string' ? it : it && typeof it === 'object' ? it.src : null;
          if (typeof src !== 'string') { if (it && typeof it === 'object') localNames++; continue; }
          const name = it.name === undefined || it.name === null || typeof it.name === 'object' ? undefined : String(it.name).slice(0, 300);
          if (isUrl(src)) entries.push({ src, name: name || undefined });
          else localNames++;
        }
      } else {
        if (/#EXT-X-(TARGETDURATION|STREAM-INF)/.test(text)) { osd('That is a stream, not a playlist — paste its URL instead', 3000); return; }
        let pendingName = null;
        for (const raw of text.split(/\r?\n/)) {
          const line = raw.trim();
          if (!line) continue;
          if (line.startsWith('#EXTINF')) { pendingName = line.split(',').slice(1).join(',').trim() || null; continue; }
          if (line.startsWith('#')) continue;
          if (isUrl(line)) entries.push({ src: line, name: pendingName || undefined });
          else localNames++;
          pendingName = null;
        }
      }
    } catch { osd('Could not read that playlist'); return; }
    if (entries.length) Nova.addUrls(entries, Nova.index === -1);
    osd(`Imported ${entries.length} link${entries.length === 1 ? '' : 's'}` +
      (localNames ? ` · ${localNames} local file${localNames === 1 ? '' : 's'} skipped (open them to add)` : ''), 3000);
  });
})();
