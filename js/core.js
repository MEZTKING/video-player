/* NovaPlayer core: playback, playlist, controls, keyboard, and the hook API used by feature modules. */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const video = $('video');
  const player = $('player');
  const layout = $('layout');

  const ui = new Proxy({}, { get: (_, id) => $(id) });

  /* ---------- small utilities ---------- */
  const store = {
    get(k, d) { try { const v = localStorage.getItem('nova:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('nova:' + k, JSON.stringify(v)); } catch { /* quota or blocked */ } },
    del(k) { try { localStorage.removeItem('nova:' + k); } catch { /* ignore */ } },
  };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const fmt = (s, ms) => {
    if (!isFinite(s)) return s === Infinity ? 'LIVE' : '0:00';
    const neg = s < 0; s = Math.abs(s);
    const whole = Math.floor(s);
    const h = Math.floor(whole / 3600), m = Math.floor((whole % 3600) / 60), sec = whole % 60;
    let out = (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(sec).padStart(2, '0');
    if (ms) out += '.' + String(Math.floor((s - whole) * 1000)).padStart(3, '0');
    return (neg ? '-' : '') + out;
  };
  const parseTime = (str) => {
    const parts = String(str).trim().replace(',', '.').split(':').map(Number);
    if (!parts.length || parts.some((n) => !isFinite(n))) return NaN;
    return parts.reduce((acc, n) => acc * 60 + n, 0);
  };
  let osdTimer;
  const osd = (text, ms = 1000) => {
    ui.osd.textContent = text;
    ui.osd.classList.add('show');
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => ui.osd.classList.remove('show'), ms);
  };
  const download = (blob, name) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- event hub ---------- */
  const listeners = {};
  const on = (evt, fn) => { (listeners[evt] ||= []).push(fn); };
  const emit = (evt, ...args) => {
    for (const fn of listeners[evt] || []) {
      try { fn(...args); } catch (err) { console.error('[Nova] ' + evt + ' handler failed', err); }
    }
  };

  /* ---------- playlist ---------- */
  // item: { name, src, key, type: 'url' | 'file', stream?: 'hls' | 'dash', duration?, missing? }
  let playlist = [];
  let index = -1;
  let loadToken = 0;
  const sourceHandlers = [];   // async (item, video) => true if it attached the source itself
  const resolvers = [];        // async (item, interactive) => src string or null (restores saved files)
  const previewLabelers = [];  // (time) => string
  const keymap = {};           // 'shift+b' => fn

  const persist = () => {
    // A converted item plays from a temporary blob; always save its original address.
    store.set('playlist', playlist.map(({ name, key, type, stream, duration, src, originalSrc }) => ({
      name, key, type, stream,
      duration: isFinite(duration) ? duration : undefined,
      src: type === 'url' ? (originalSrc || src) : undefined,
    })));
    emit('playlistchange', playlist);
  };

  const MEDIA_EXT = /\.(mkv|mk3d|mp4|m4v|webm|ogv|ogm|mov|qt|avi|divx|xvid|wmv|asf|flv|f4v|ts|m2ts|mts|m2t|tp|trp|3gp|3g2|mpg|mpeg|mpe|m1v|m2v|vob|evo|rm|rmvb|dv|mxf|nut|y4m|wtv|dvr-ms|h264|264|h265|hevc|265|ivf|mp3|m4a|m4b|aac|ac3|eac3|dts|wav|wv|ogg|oga|opus|flac|alac|aif|aiff|ape|wma|amr|mka|mid|caf)$/i;
  const isMedia = (f) => f.type.startsWith('video/') || f.type.startsWith('audio/') || MEDIA_EXT.test(f.name);

  function addFiles(fileList, handlesPromise) {
    const added = [];
    for (const f of fileList) {
      if (/\.(srt|vtt|ass|ssa|sbv)$/i.test(f.name)) { emit('subtitlefile', f); continue; }
      if (!isMedia(f)) continue;
      const key = 'f:' + f.name + ':' + f.size;
      let item = playlist.find((i) => i.key === key);
      if (item) {
        if (!item.src) item.src = URL.createObjectURL(f);
        item.missing = false;
      } else {
        item = { name: f.name, src: URL.createObjectURL(f), key, type: 'file' };
        playlist.push(item);
      }
      added.push({ item, file: f });
    }
    if (!added.length) return;
    emit('filesadded', added, handlesPromise);
    persist();
    render();
    const cur = playlist[index];
    if (!cur || !cur.src || cur.missing) load(playlist.indexOf(added[0].item), true);
    else osd(added.length === 1 ? 'Added to playlist' : added.length + ' videos added');
  }

  function addUrls(entries, play = true) {
    let first = null;
    for (const e of entries) {
      let name = e.name;
      if (!name) {
        try { name = decodeURIComponent(new URL(e.src).pathname.split('/').pop()) || e.src; } catch { continue; }
      }
      const key = 'u:' + e.src;
      let item = playlist.find((i) => i.key === key);
      if (!item) {
        item = { name, src: e.src, key, type: 'url' };
        playlist.push(item);
      }
      first ||= item;
    }
    persist();
    render();
    if (first && play) load(playlist.indexOf(first), true);
    return first;
  }

  function render() {
    const list = ui.plList;
    list.innerHTML = '';
    playlist.forEach((item, i) => {
      const li = document.createElement('li');
      li.draggable = true;
      li.className = (i === index ? 'current ' : '') + (item.src || item.type === 'url' ? '' : 'missing');
      const badge = item.stream ? `<span class="tag">${item.stream.toUpperCase()}</span>` : '';
      li.innerHTML = `<span class="idx">${i === index ? '▶' : i + 1}</span>
        <span class="name"></span>${badge}<span class="dur">${item.duration && isFinite(item.duration) ? fmt(item.duration) : ''}</span>
        <button class="rm" title="Remove">✕</button>`;
      const nameEl = li.querySelector('.name');
      nameEl.textContent = item.name;
      nameEl.title = item.src || item.type === 'url' ? item.name : item.name + ' — click to re-open this file';
      li.addEventListener('click', (e) => {
        if (e.target.classList.contains('rm')) { remove(i); return; }
        load(i, true);
      });
      li.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-nova-index', String(i)); });
      li.addEventListener('dragover', (e) => { e.preventDefault(); li.classList.add('drag-over'); });
      li.addEventListener('dragleave', () => li.classList.remove('drag-over'));
      li.addEventListener('drop', (e) => {
        li.classList.remove('drag-over');
        const from = e.dataTransfer.getData('text/x-nova-index');
        if (from === '') return;
        e.preventDefault(); e.stopPropagation();
        move(Number(from), i);
      });
      list.appendChild(li);
    });
  }

  function move(from, to) {
    if (from === to) return;
    const cur = playlist[index];
    const [it] = playlist.splice(from, 1);
    playlist.splice(to, 0, it);
    index = playlist.indexOf(cur);
    persist();
    render();
  }

  function unloadVideo() {
    emit('beforeload', null);
    video.removeAttribute('src');
    video.load();
    previewVideo.removeAttribute('src');
    player.classList.remove('has-video');
    document.title = 'NovaPlayer — Video Player';
  }

  function remove(i) {
    const [it] = playlist.splice(i, 1);
    if (it.type === 'file' && it.src) URL.revokeObjectURL(it.src);
    emit('itemremoved', it);
    if (i === index) {
      index = -1;
      unloadVideo();
      if (playlist.length) load(Math.min(i, playlist.length - 1), false);
    } else if (i < index) index--;
    persist();
    render();
  }

  function clearPlaylist() {
    playlist.forEach((it) => { if (it.type === 'file' && it.src) URL.revokeObjectURL(it.src); emit('itemremoved', it); });
    playlist = [];
    index = -1;
    unloadVideo();
    persist();
    render();
    emit('itemchange', null);
  }

  async function resolve(item, interactive) {
    for (const r of resolvers) {
      try {
        const src = await r(item, interactive);
        if (src) return src;
      } catch (err) { console.warn('[Nova] resolver failed', err); }
    }
    return null;
  }

  async function load(i, autoplay) {
    const item = playlist[i];
    if (!item) return false;
    saveProgress();
    const token = ++loadToken;

    if (!item.src) {
      item.src = await resolve(item, autoplay);
      if (token !== loadToken) return false;
      if (!item.src) {
        item.missing = true;
        render();
        if (autoplay) {
          osd('Re-open “' + item.name + '” to play it', 2500);
          openFiles();
        }
        return false;
      }
      item.missing = false;
    }

    index = i;
    clearAB();
    emit('beforeload', item);
    video.removeAttribute('src');
    player.classList.add('has-video', 'loading');
    document.title = item.name + ' — NovaPlayer';
    render();

    let handled = false;
    for (const h of sourceHandlers) {
      try { if (await h(item, video)) { handled = true; break; } } catch (err) {
        console.error('[Nova] source handler failed', err);
        osd('Could not open stream', 2500);
        player.classList.remove('loading');
        return false;
      }
      if (token !== loadToken) return false;
    }
    if (!handled) video.src = item.src;

    if (item.stream) previewVideo.removeAttribute('src');
    else previewVideo.src = item.src;

    video.addEventListener('loadedmetadata', () => {
      if (token !== loadToken) return;
      const saved = store.get('pos:' + item.key, 0);
      if (!item.partial && isFinite(video.duration) && saved > 5 && saved < video.duration - 5) {
        video.currentTime = saved;
        osd('Resumed at ' + fmt(saved));
      }
      if (!item.partial) item.duration = video.duration;
      persist();
      render();
    }, { once: true });

    if (autoplay) video.play().catch(() => {});
    if ('mediaSession' in navigator) {
      try { navigator.mediaSession.metadata = new MediaMetadata({ title: item.name, artist: 'NovaPlayer' }); } catch { /* ignore */ }
    }
    emit('itemchange', item);
    return true;
  }

  const next = () => {
    if (!playlist.length) return;
    if (index < playlist.length - 1) load(index + 1, true); else osd('End of playlist');
  };
  const prev = () => {
    if (video.currentTime > 3) { video.currentTime = 0; return; }
    if (index > 0) load(index - 1, true);
  };

  function openFiles() {
    if (Nova.pickFiles) Nova.pickFiles().catch(() => ui.fileInput.click());
    else ui.fileInput.click();
  }

  /* ---------- resume positions ---------- */
  let lastSave = 0;
  function saveProgress() {
    const item = playlist[index];
    if (!item || item.partial || !isFinite(video.duration) || !video.duration) return;
    const t = video.currentTime;
    store.set('pos:' + item.key, t > video.duration - 5 ? 0 : t);
  }

  /* ---------- play / pause ---------- */
  const togglePlay = () => {
    if (!player.classList.contains('has-video')) { openFiles(); return; }
    if (video.paused || video.ended) video.play().catch(() => {}); else video.pause();
  };
  const updatePlayState = () => {
    ui.playBtn.textContent = video.paused ? '▶' : '⏸';
    player.classList.toggle('paused', video.paused);
  };

  /* ---------- seeking / progress bar ---------- */
  const seekable = () => isFinite(video.duration) && video.duration > 0;
  const seekTo = (t) => { if (seekable()) video.currentTime = clamp(t, 0, video.duration); };
  const seekBy = (s) => {
    if (!seekable()) return;
    seekTo(video.currentTime + s);
    osd((s > 0 ? '+' : '') + s + 's');
  };

  function updateProgress() {
    const d = video.duration;
    const pct = seekable() ? (video.currentTime / d) * 100 : 0;
    ui.played.style.width = pct + '%';
    ui.thumb.style.left = pct + '%';
    ui.current.textContent = fmt(video.currentTime);
    if (video.buffered.length && seekable()) {
      ui.buffered.style.width = (video.buffered.end(video.buffered.length - 1) / d) * 100 + '%';
    }
  }

  const posToTime = (clientX) => {
    const r = ui.progress.getBoundingClientRect();
    const ratio = clamp((clientX - r.left) / r.width, 0, 1);
    return { ratio, time: ratio * (video.duration || 0) };
  };

  let scrubbing = false;
  ui.progress.addEventListener('pointerdown', (e) => {
    if (!seekable()) return;
    scrubbing = true;
    ui.progress.setPointerCapture(e.pointerId);
    seekTo(posToTime(e.clientX).time);
  });
  ui.progress.addEventListener('pointermove', (e) => {
    if (!seekable()) return;
    const { ratio, time } = posToTime(e.clientX);
    ui.preview.style.left = clamp(ratio * 100, 9, 91) + '%';
    ui.previewTime.textContent = fmt(time);
    ui.previewLabel.textContent = previewLabelers.map((f) => f(time)).filter(Boolean).join(' · ');
    requestPreview(time);
    if (scrubbing) seekTo(time);
  });
  ui.progress.addEventListener('pointerup', () => { scrubbing = false; });

  // Hover thumbnails: a hidden second <video> seeks to the hovered time and draws into a canvas.
  const previewVideo = document.createElement('video');
  previewVideo.muted = true;
  previewVideo.preload = 'auto';
  const pctx = ui.previewCanvas.getContext('2d');
  let pendingPreview = null, previewBusy = false;
  function requestPreview(t) {
    if (!previewVideo.getAttribute('src')) { ui.previewCanvas.hidden = true; return; }
    ui.previewCanvas.hidden = false;
    pendingPreview = t;
    if (!previewBusy) runPreview();
  }
  function runPreview() {
    if (pendingPreview === null) { previewBusy = false; return; }
    previewBusy = true;
    const t = pendingPreview; pendingPreview = null;
    previewVideo.currentTime = t;
  }
  previewVideo.addEventListener('seeked', () => {
    try { pctx.drawImage(previewVideo, 0, 0, 160, 90); } catch { /* not ready */ }
    runPreview();
  });
  previewVideo.addEventListener('error', () => { previewBusy = false; });

  /* ---------- volume ---------- */
  function setVolume(v) {
    video.volume = clamp(v, 0, 1);
    video.muted = video.volume === 0;
  }
  function updateVolumeUI() {
    const v = video.muted ? 0 : video.volume;
    ui.volume.value = v;
    ui.muteBtn.textContent = v === 0 ? '🔇' : v < 0.5 ? '🔉' : '🔊';
    store.set('volume', video.volume);
    store.set('muted', video.muted);
  }
  ui.volume.addEventListener('input', () => { video.muted = false; setVolume(+ui.volume.value); });
  ui.muteBtn.addEventListener('click', () => { video.muted = !video.muted; if (!video.muted && video.volume === 0) video.volume = 0.5; });

  /* ---------- speed / picture ---------- */
  function setSpeed(r, quiet) {
    r = clamp(Math.round(r * 100) / 100, 0.1, 4);
    video.playbackRate = r;
    if ([...ui.speed.options].some((o) => +o.value === r)) ui.speed.value = String(r);
    if (!quiet) osd(r + '×');
    store.set('speed', r);
  }
  ui.speed.addEventListener('change', () => setSpeed(+ui.speed.value));
  ui.fit.addEventListener('change', () => { video.style.objectFit = ui.fit.value; store.set('fit', ui.fit.value); });

  function applyFx() {
    video.style.filter = `brightness(${ui.brightness.value}) contrast(${ui.contrast.value}) saturate(${ui.saturate.value})`;
    video.style.transform = ui.mirror.checked ? 'scaleX(-1)' : '';
  }
  [ui.brightness, ui.contrast, ui.saturate, ui.mirror].forEach((el) => el.addEventListener('input', applyFx));
  ui.resetFx.addEventListener('click', () => {
    ui.brightness.value = ui.contrast.value = ui.saturate.value = 1;
    ui.mirror.checked = false;
    applyFx(); osd('Picture reset');
  });
  ui.autoplayNext.addEventListener('change', () => store.set('autoplayNext', ui.autoplayNext.checked));

  ui.settingsBtn.addEventListener('click', (e) => { e.stopPropagation(); ui.settingsMenu.classList.toggle('open'); });
  ui.settingsMenu.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', () => ui.settingsMenu.classList.remove('open'));

  /* ---------- loop & A-B repeat ---------- */
  function toggleLoop() {
    video.loop = !video.loop;
    ui.loopBtn.classList.toggle('active', video.loop);
    osd(video.loop ? 'Loop on' : 'Loop off');
  }
  ui.loopBtn.addEventListener('click', toggleLoop);

  let abA = null, abB = null;
  function cycleAB() {
    if (!seekable()) return;
    if (abA === null) { abA = video.currentTime; osd('A: ' + fmt(abA)); }
    else if (abB === null) {
      if (video.currentTime <= abA) { osd('B must be after A'); return; }
      abB = video.currentTime; osd('Repeat ' + fmt(abA) + ' → ' + fmt(abB));
      video.currentTime = abA;
    } else { clearAB(); osd('A-B off'); }
    drawAB();
  }
  function clearAB() { abA = abB = null; drawAB(); }
  function drawAB() {
    ui.abBtn.classList.toggle('active', abA !== null);
    if (abA === null || !seekable()) { ui.abRange.style.display = 'none'; return; }
    const end = abB ?? abA;
    ui.abRange.style.display = 'block';
    ui.abRange.style.left = (abA / video.duration) * 100 + '%';
    ui.abRange.style.width = Math.max(0.4, ((end - abA) / video.duration) * 100) + '%';
  }
  ui.abBtn.addEventListener('click', cycleAB);

  /* ---------- screenshot ---------- */
  function frameCanvas(width) {
    const w = width || video.videoWidth;
    const h = Math.round((w / video.videoWidth) * video.videoHeight);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: !!width });
    ctx.filter = video.style.filter || 'none';
    if (ui.mirror.checked) { ctx.translate(w, 0); ctx.scale(-1, 1); }
    ctx.drawImage(video, 0, 0, w, h);
    return c;
  }
  function screenshot() {
    if (!video.videoWidth) return;
    try {
      frameCanvas().toBlob((blob) => {
        if (!blob) { osd('Screenshot blocked (cross-origin video)'); return; }
        const base = (playlist[index]?.name || 'video').replace(/\.[^.]+$/, '');
        download(blob, `${base}_${fmt(video.currentTime).replace(/:/g, '-')}.png`);
        osd('Screenshot saved');
      });
    } catch { osd('Screenshot blocked (cross-origin video)'); }
  }
  ui.shotBtn.addEventListener('click', screenshot);

  /* ---------- views ---------- */
  const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  function toggleFullscreen() {
    if (fsElement()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
    const req = player.requestFullscreen || player.webkitRequestFullscreen;
    if (req) { const r = req.call(player); if (r?.catch) r.catch(() => {}); }
    else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen(); // iPhone: only the video can go fullscreen
    else osd('Fullscreen not supported');
  }
  async function togglePiP() {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (document.pictureInPictureEnabled && video.requestPictureInPicture) await video.requestPictureInPicture();
      else if (video.webkitSupportsPresentationMode?.('picture-in-picture')) {
        video.webkitSetPresentationMode(video.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture');
      } else osd('Picture-in-Picture is not supported in this browser');
    } catch { osd('PiP unavailable'); }
  }
  function toggleTheater() {
    layout.classList.toggle('theater');
    ui.theaterBtn.classList.toggle('active', layout.classList.contains('theater'));
  }
  ui.fsBtn.addEventListener('click', toggleFullscreen);
  ui.pipBtn.addEventListener('click', togglePiP);
  ui.theaterBtn.addEventListener('click', toggleTheater);
  ui.playlistBtn.addEventListener('click', () => {
    layout.classList.toggle('no-side');
    store.set('sideHidden', layout.classList.contains('no-side'));
  });
  const onFs = () => ui.fsBtn.classList.toggle('active', !!fsElement());
  document.addEventListener('fullscreenchange', onFs);
  document.addEventListener('webkitfullscreenchange', onFs);

  /* ---------- side panel tabs ---------- */
  function showTab(name) {
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === name));
    store.set('tab', name);
    if (layout.classList.contains('no-side')) layout.classList.remove('no-side');
    emit('tab', name);
  }
  ui.tabs.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) showTab(b.dataset.tab); });

  /* ---------- auto-hide controls ---------- */
  let idleTimer;
  function wake() {
    player.classList.remove('idle', 'hide-cursor');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (!video.paused && !ui.settingsMenu.classList.contains('open')) player.classList.add('idle', 'hide-cursor');
    }, 2500);
  }
  player.addEventListener('mousemove', wake);
  player.addEventListener('touchstart', wake, { passive: true });
  player.addEventListener('mouseleave', () => { if (!video.paused) player.classList.add('idle'); });

  /* ---------- video events ---------- */
  video.addEventListener('play', () => { updatePlayState(); wake(); });
  video.addEventListener('pause', () => { updatePlayState(); saveProgress(); });
  video.addEventListener('timeupdate', () => {
    if (!scrubbing) updateProgress();
    if (abA !== null && abB !== null && video.currentTime >= abB) video.currentTime = abA;
    const now = Date.now();
    if (now - lastSave > 3000) { lastSave = now; saveProgress(); }
  });
  video.addEventListener('progress', updateProgress);
  video.addEventListener('durationchange', () => {
    ui.duration.textContent = fmt(video.duration);
    ui.liveBadge.classList.toggle('show', video.duration === Infinity);
    drawAB();
    emit('duration', video.duration);
  });
  video.addEventListener('loadedmetadata', () => {
    ui.duration.textContent = fmt(video.duration);
    updateProgress();
    video.playbackRate = store.get('speed', 1);
  });
  video.addEventListener('volumechange', updateVolumeUI);
  video.addEventListener('waiting', () => player.classList.add('loading'));
  video.addEventListener('canplay', () => player.classList.remove('loading'));
  video.addEventListener('playing', () => player.classList.remove('loading'));
  video.addEventListener('loadeddata', () => player.classList.remove('loading'));
  video.addEventListener('ended', () => {
    saveProgress();
    if (ui.autoplayNext.checked && index < playlist.length - 1) load(index + 1, true);
  });
  video.addEventListener('error', () => {
    player.classList.remove('loading');
    if (!video.getAttribute('src') || playlist[index]?.stream) return;
    // The compatibility module offers to convert; without it, just say so.
    if (listeners.playerror?.length) emit('playerror', playlist[index], video.error);
    else osd('Cannot play this file or format', 2500);
  });
  video.addEventListener('click', togglePlay);
  video.addEventListener('dblclick', toggleFullscreen);

  /* ---------- buttons ---------- */
  ui.playBtn.addEventListener('click', togglePlay);
  ui.nextBtn.addEventListener('click', next);
  ui.prevBtn.addEventListener('click', prev);
  ui.backBtn.addEventListener('click', () => seekBy(-10));
  ui.fwdBtn.addEventListener('click', () => seekBy(10));
  ui.openBtn.addEventListener('click', openFiles);
  ui.shuffleBtn.addEventListener('click', () => {
    const cur = playlist[index];
    for (let i = playlist.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [playlist[i], playlist[j]] = [playlist[j], playlist[i]];
    }
    index = playlist.indexOf(cur);
    persist(); render(); osd('Shuffled');
  });
  let clearArmed = 0;
  ui.clearBtn.addEventListener('click', () => {
    if (!playlist.length) return;
    if (Date.now() - clearArmed > 2500) { clearArmed = Date.now(); osd('Click Clear again to empty the playlist'); return; }
    clearArmed = 0;
    clearPlaylist();
  });

  /* ---------- files, URLs, drag & drop ---------- */
  ui.fileInput.addEventListener('change', () => { addFiles(ui.fileInput.files); ui.fileInput.value = ''; });
  ui.urlForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const url = ui.urlInput.value.trim();
    if (!url) return;
    try { new URL(url); } catch { osd('That is not a valid URL'); return; }
    addUrls([{ src: url }]);
    ui.urlInput.value = '';
  });

  let dragDepth = 0;
  const isFileDrag = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  document.addEventListener('dragenter', (e) => { if (isFileDrag(e)) { dragDepth++; player.classList.add('dragging'); } });
  document.addEventListener('dragleave', (e) => { if (isFileDrag(e) && --dragDepth <= 0) { dragDepth = 0; player.classList.remove('dragging'); } });
  document.addEventListener('dragover', (e) => { if (isFileDrag(e)) e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth = 0; player.classList.remove('dragging');
    // File handles must be requested synchronously inside the drop event.
    const handles = Nova.handlesFromDrop ? Nova.handlesFromDrop(e.dataTransfer) : null;
    addFiles(e.dataTransfer.files, handles);
  });

  /* ---------- keyboard ---------- */
  const help = (open) => ui.helpModal.classList.toggle('open', open);
  ui.closeHelp.addEventListener('click', () => help(false));
  ui.helpBtn.addEventListener('click', () => help(true));
  ui.helpModal.addEventListener('click', (e) => { if (e.target === ui.helpModal) help(false); });

  document.addEventListener('keydown', (e) => {
    const t = e.target;
    const typing = (t.tagName === 'INPUT' && !['range', 'checkbox', 'color', 'button'].includes(t.type)) ||
      t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable;
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    const lower = k.length === 1 ? k.toLowerCase() : k.toLowerCase();
    const combo = (e.shiftKey && (/^[a-z]$/.test(lower) || lower.startsWith('arrow')) ? 'shift+' : '') + lower;
    const handled = () => { e.preventDefault(); wake(); };

    if (keymap[combo]) { handled(); keymap[combo](e); return; }

    switch (combo) {
      case 'shift+n': handled(); next(); return;
      case 'shift+p': handled(); prev(); return;
    }
    switch (k) {
      case ' ': case 'k': case 'K': handled(); togglePlay(); break;
      case 'ArrowLeft': handled(); seekBy(-5); break;
      case 'ArrowRight': handled(); seekBy(5); break;
      case 'j': case 'J': handled(); seekBy(-10); break;
      case 'l': case 'L': handled(); seekBy(10); break;
      case 'ArrowUp': handled(); video.muted = false; setVolume(video.volume + 0.05); osd('Volume ' + Math.round(video.volume * 100) + '%'); break;
      case 'ArrowDown': handled(); setVolume(video.volume - 0.05); osd('Volume ' + Math.round(video.volume * 100) + '%'); break;
      case 'm': case 'M': handled(); video.muted = !video.muted; osd(video.muted ? 'Muted' : 'Unmuted'); break;
      case 'f': case 'F': handled(); toggleFullscreen(); break;
      case 't': case 'T': handled(); toggleTheater(); break;
      case 'p': case 'P': handled(); togglePiP(); break;
      case 'r': case 'R': handled(); toggleLoop(); break;
      case 'b': handled(); cycleAB(); break;
      case 's': case 'S': handled(); screenshot(); break;
      case '<': handled(); setSpeed(video.playbackRate - 0.25); break;
      case '>': handled(); setSpeed(video.playbackRate + 0.25); break;
      case ',': if (video.paused) { handled(); video.currentTime = Math.max(0, video.currentTime - 1 / 30); } break;
      case '.': if (video.paused) { handled(); video.currentTime = Math.min(video.duration || 0, video.currentTime + 1 / 30); } break;
      case '?': handled(); help(!ui.helpModal.classList.contains('open')); break;
      case 'Escape': help(false); ui.settingsMenu.classList.remove('open'); break;
      default:
        if (/^[0-9]$/.test(k) && seekable()) { handled(); video.currentTime = video.duration * (+k / 10); }
    }
  });

  /* ---------- media session (hardware keys / lock screen) ---------- */
  if ('mediaSession' in navigator) {
    const set = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch { /* unsupported */ } };
    set('play', () => video.play());
    set('pause', () => video.pause());
    set('previoustrack', prev);
    set('nexttrack', next);
    set('seekbackward', () => seekBy(-10));
    set('seekforward', () => seekBy(10));
  }
  window.addEventListener('beforeunload', saveProgress);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveProgress(); });

  /* ---------- start ---------- */
  async function start() {
    video.volume = store.get('volume', 1);
    video.muted = store.get('muted', false);
    ui.autoplayNext.checked = store.get('autoplayNext', true);
    ui.fit.value = store.get('fit', 'contain');
    video.style.objectFit = ui.fit.value;
    ui.speed.value = String(store.get('speed', 1));
    if (store.get('sideHidden', false)) layout.classList.add('no-side');
    showTab(store.get('tab', 'list'));
    updateVolumeUI();
    updatePlayState();
    const probe = document.createElement('video');
    probe.volume = 0.5;
    if (probe.volume !== 0.5) player.classList.add('fixed-volume'); // iOS: hardware buttons only

    playlist = store.get('playlist', null) ||
      // migrate the v1 storage format
      store.get('urlPlaylist', []).map((i) => ({ ...i, type: 'url' }));
    playlist.forEach((i) => { if (i.type !== 'url') i.src = null; });
    render();
    emit('start');

    // Re-open the first item that can be restored without asking (URLs, or files with saved access).
    for (let i = 0; i < playlist.length; i++) {
      const it = playlist[i];
      if (it.type === 'url' || (it.src = await resolve(it, false))) { await load(i, false); break; }
    }
    render();
    emit('ready');
  }

  window.Nova = {
    video, player, ui, store, fmt, parseTime, osd, clamp, download, escapeHtml,
    on, emit, keymap, sourceHandlers, resolvers, previewLabelers,
    get playlist() { return playlist; },
    get index() { return index; },
    current: () => playlist[index] || null,
    getAB: () => ({ a: abA, b: abB }),
    addFiles, addUrls, load, next, prev, remove, render, persist, openFiles,
    seekTo, seekBy, setSpeed, togglePlay, frameCanvas, showTab, wake, start,
    pickFiles: null, handlesFromDrop: null,
  };
})();
