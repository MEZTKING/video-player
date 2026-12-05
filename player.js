(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const video = $('video');
  const player = $('player');
  const layout = $('layout');

  const ui = {
    play: $('playBtn'), prev: $('prevBtn'), next: $('nextBtn'),
    back: $('backBtn'), fwd: $('fwdBtn'), mute: $('muteBtn'), volume: $('volume'),
    current: $('current'), duration: $('duration'),
    progress: $('progress'), played: $('played'), buffered: $('buffered'), thumb: $('thumb'),
    abRange: $('abRange'), preview: $('preview'), previewCanvas: $('previewCanvas'), previewTime: $('previewTime'),
    ab: $('abBtn'), loop: $('loopBtn'), cc: $('ccBtn'), shot: $('shotBtn'),
    settings: $('settingsBtn'), menu: $('settingsMenu'),
    speed: $('speed'), fit: $('fit'), brightness: $('brightness'), contrast: $('contrast'),
    saturate: $('saturate'), boost: $('boost'), autoplayNext: $('autoplayNext'), mirror: $('mirror'),
    resetFx: $('resetFx'),
    playlistBtn: $('playlistBtn'), theater: $('theaterBtn'), pip: $('pipBtn'), fs: $('fsBtn'),
    osd: $('osd'), list: $('plList'), shuffle: $('shuffleBtn'), clear: $('clearBtn'),
    fileInput: $('fileInput'), subInput: $('subInput'), urlForm: $('urlForm'), urlInput: $('urlInput'),
    help: $('helpModal'), closeHelp: $('closeHelp'),
  };

  const store = {
    get(k, d) { try { const v = localStorage.getItem('nova:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('nova:' + k, JSON.stringify(v)); } catch { /* quota */ } },
  };

  /* ---------- helpers ---------- */
  const fmt = (s) => {
    if (!isFinite(s)) return '0:00';
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const mm = h ? String(m).padStart(2, '0') : m;
    return (h ? h + ':' : '') + mm + ':' + String(sec).padStart(2, '0');
  };
  let osdTimer;
  const osd = (text) => {
    ui.osd.textContent = text;
    ui.osd.classList.add('show');
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => ui.osd.classList.remove('show'), 900);
  };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /* ---------- playlist ---------- */
  // item: { name, src, key, isFile, duration }
  let playlist = store.get('urlPlaylist', []).map((i) => ({ ...i, isFile: false }));
  let index = -1;
  let subtitleTrack = null;

  const persistPlaylist = () =>
    store.set('urlPlaylist', playlist.filter((i) => !i.isFile).map(({ name, src, key, duration }) => ({ name, src, key, duration })));

  function addFiles(files) {
    const start = playlist.length;
    for (const f of files) {
      if (/\.(srt|vtt)$/i.test(f.name)) { loadSubtitleFile(f); continue; }
      if (!f.type.startsWith('video/') && !f.type.startsWith('audio/') && !/\.(mkv|mp4|webm|ogv|mov|m4v|mp3|wav|ogg|flac)$/i.test(f.name)) continue;
      playlist.push({ name: f.name, src: URL.createObjectURL(f), key: 'f:' + f.name + ':' + f.size, isFile: true });
    }
    renderPlaylist();
    if (index === -1 && playlist.length > start) load(start, true);
  }

  function addUrl(url) {
    let name;
    try { name = decodeURIComponent(new URL(url).pathname.split('/').pop()) || url; } catch { osd('Invalid URL'); return; }
    playlist.push({ name, src: url, key: 'u:' + url, isFile: false });
    persistPlaylist();
    renderPlaylist();
    load(playlist.length - 1, true);
  }

  function renderPlaylist() {
    ui.list.innerHTML = '';
    playlist.forEach((item, i) => {
      const li = document.createElement('li');
      li.draggable = true;
      li.className = i === index ? 'current' : '';
      li.innerHTML = `<span class="idx">${i === index ? '▶' : i + 1}</span>
        <span class="name"></span><span class="dur">${item.duration ? fmt(item.duration) : ''}</span>
        <button class="rm" title="Remove">✕</button>`;
      li.querySelector('.name').textContent = item.name;
      li.querySelector('.name').title = item.name;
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
      ui.list.appendChild(li);
    });
  }

  function move(from, to) {
    if (from === to) return;
    const cur = playlist[index];
    const [it] = playlist.splice(from, 1);
    playlist.splice(to, 0, it);
    index = playlist.indexOf(cur);
    persistPlaylist();
    renderPlaylist();
  }

  function remove(i) {
    const [it] = playlist.splice(i, 1);
    if (it.isFile) URL.revokeObjectURL(it.src);
    if (i === index) {
      video.removeAttribute('src'); video.load();
      index = -1;
      player.classList.remove('has-video');
      if (playlist.length) load(Math.min(i, playlist.length - 1), false);
    } else if (i < index) index--;
    persistPlaylist();
    renderPlaylist();
  }

  function load(i, autoplay) {
    if (i < 0 || i >= playlist.length) return;
    saveProgress();
    index = i;
    const item = playlist[i];
    clearAB();
    removeSubtitles();
    video.src = item.src;
    previewVideo.src = item.src;
    player.classList.add('has-video');
    document.title = item.name + ' — NovaPlayer';
    renderPlaylist();
    video.addEventListener('loadedmetadata', () => {
      const saved = store.get('pos:' + item.key, 0);
      if (saved > 5 && saved < video.duration - 5) {
        video.currentTime = saved;
        osd('Resumed at ' + fmt(saved));
      }
      item.duration = video.duration;
      persistPlaylist();
      renderPlaylist();
    }, { once: true });
    if (autoplay) video.play().catch(() => {});
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: item.name, artist: 'NovaPlayer' });
    }
  }

  const next = () => {
    if (!playlist.length) return;
    if (index < playlist.length - 1) load(index + 1, true); else osd('End of playlist');
  };
  const prev = () => {
    if (video.currentTime > 3) { video.currentTime = 0; return; }
    if (index > 0) load(index - 1, true);
  };

  /* ---------- progress persistence ---------- */
  let lastSave = 0;
  function saveProgress() {
    const item = playlist[index];
    if (!item || !isFinite(video.duration)) return;
    const t = video.currentTime;
    store.set('pos:' + item.key, t > video.duration - 5 ? 0 : t);
  }

  /* ---------- play / pause ---------- */
  const togglePlay = () => {
    if (!player.classList.contains('has-video')) { ui.fileInput.click(); return; }
    video.paused || video.ended ? video.play() : video.pause();
  };
  const updatePlayState = () => {
    const paused = video.paused;
    ui.play.textContent = paused ? '▶' : '⏸';
    player.classList.toggle('paused', paused);
  };

  /* ---------- seeking / progress bar ---------- */
  const seekBy = (s) => {
    if (!isFinite(video.duration)) return;
    video.currentTime = clamp(video.currentTime + s, 0, video.duration);
    osd((s > 0 ? '+' : '') + s + 's');
  };

  function updateProgress() {
    const d = video.duration;
    const pct = isFinite(d) && d ? (video.currentTime / d) * 100 : 0;
    ui.played.style.width = pct + '%';
    ui.thumb.style.left = pct + '%';
    ui.current.textContent = fmt(video.currentTime);
    if (video.buffered.length && isFinite(d)) {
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
    if (!isFinite(video.duration)) return;
    scrubbing = true;
    ui.progress.setPointerCapture(e.pointerId);
    video.currentTime = posToTime(e.clientX).time;
  });
  ui.progress.addEventListener('pointermove', (e) => {
    const { ratio, time } = posToTime(e.clientX);
    ui.preview.style.left = clamp(ratio * 100, 8, 92) + '%';
    ui.previewTime.textContent = fmt(time);
    requestPreview(time);
    if (scrubbing) video.currentTime = time;
  });
  ui.progress.addEventListener('pointerup', () => { scrubbing = false; });

  // Hover thumbnail preview using a hidden second video element
  const previewVideo = document.createElement('video');
  previewVideo.muted = true;
  previewVideo.preload = 'auto';
  const pctx = ui.previewCanvas.getContext('2d');
  let pendingPreview = null, previewBusy = false;
  function requestPreview(t) {
    if (!previewVideo.src) return;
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
    ui.mute.textContent = v === 0 ? '🔇' : v < 0.5 ? '🔉' : '🔊';
    store.set('volume', video.volume);
    store.set('muted', video.muted);
  }
  ui.volume.addEventListener('input', () => { video.muted = false; setVolume(+ui.volume.value); });
  ui.mute.addEventListener('click', () => { video.muted = !video.muted; if (!video.muted && video.volume === 0) video.volume = 0.5; });

  // Volume boost via Web Audio (created lazily; remote URLs without CORS will be silent once enabled)
  let audioCtx, gainNode;
  function setBoost(v) {
    if (v > 1 && !audioCtx) {
      try {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const srcNode = audioCtx.createMediaElementSource(video);
        gainNode = audioCtx.createGain();
        srcNode.connect(gainNode).connect(audioCtx.destination);
      } catch { osd('Boost unavailable'); return; }
    }
    if (gainNode) { gainNode.gain.value = v; audioCtx.resume(); }
    osd('Boost ' + Math.round(v * 100) + '%');
  }
  ui.boost.addEventListener('input', () => setBoost(+ui.boost.value));

  /* ---------- speed / effects ---------- */
  function setSpeed(r) {
    r = clamp(Math.round(r * 100) / 100, 0.1, 4);
    video.playbackRate = r;
    if ([...ui.speed.options].some((o) => +o.value === r)) ui.speed.value = String(r);
    osd(r + '×');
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
    ui.boost.value = 1; if (gainNode) gainNode.gain.value = 1;
    applyFx(); osd('Effects reset');
  });
  ui.autoplayNext.addEventListener('change', () => store.set('autoplayNext', ui.autoplayNext.checked));

  ui.settings.addEventListener('click', (e) => { e.stopPropagation(); ui.menu.classList.toggle('open'); });
  ui.menu.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', () => ui.menu.classList.remove('open'));

  /* ---------- loop & A-B repeat ---------- */
  ui.loop.addEventListener('click', toggleLoop);
  function toggleLoop() {
    video.loop = !video.loop;
    ui.loop.classList.toggle('active', video.loop);
    osd(video.loop ? 'Loop on' : 'Loop off');
  }

  let abA = null, abB = null;
  function cycleAB() {
    if (!isFinite(video.duration)) return;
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
    ui.ab.classList.toggle('active', abA !== null);
    if (abA === null || !isFinite(video.duration)) { ui.abRange.style.display = 'none'; return; }
    const end = abB ?? abA;
    ui.abRange.style.display = 'block';
    ui.abRange.style.left = (abA / video.duration) * 100 + '%';
    ui.abRange.style.width = Math.max(0.4, ((end - abA) / video.duration) * 100) + '%';
  }
  ui.ab.addEventListener('click', cycleAB);

  /* ---------- subtitles ---------- */
  const srtToVtt = (srt) =>
    'WEBVTT\n\n' + srt.replace(/\r+/g, '').replace(/^\d+\s*$/gm, '').replace(/(\d\d:\d\d:\d\d),(\d\d\d)/g, '$1.$2').trim();

  function loadSubtitleFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      let text = String(reader.result);
      if (!/^WEBVTT/.test(text.trim())) text = srtToVtt(text);
      removeSubtitles();
      const track = document.createElement('track');
      track.kind = 'subtitles';
      track.label = file.name;
      track.srclang = 'en';
      track.src = URL.createObjectURL(new Blob([text], { type: 'text/vtt' }));
      track.default = true;
      video.appendChild(track);
      subtitleTrack = track;
      setTimeout(() => { if (track.track) track.track.mode = 'showing'; updateCC(); }, 0);
      osd('Subtitles: ' + file.name);
    };
    reader.readAsText(file);
  }
  function removeSubtitles() {
    if (subtitleTrack) { URL.revokeObjectURL(subtitleTrack.src); subtitleTrack.remove(); subtitleTrack = null; }
    updateCC();
  }
  function toggleCC() {
    const tracks = [...video.textTracks];
    if (!tracks.length) { osd('No subtitles — load a .srt/.vtt'); ui.subInput.click(); return; }
    const on = tracks.some((t) => t.mode === 'showing');
    tracks.forEach((t) => (t.mode = on ? 'hidden' : 'showing'));
    if (!on) tracks.slice(1).forEach((t) => (t.mode = 'hidden'));
    osd(on ? 'Subtitles off' : 'Subtitles on');
    updateCC();
  }
  function updateCC() {
    ui.cc.classList.toggle('active', [...video.textTracks].some((t) => t.mode === 'showing'));
  }
  ui.cc.addEventListener('click', toggleCC);
  ui.subInput.addEventListener('change', () => { if (ui.subInput.files[0]) loadSubtitleFile(ui.subInput.files[0]); ui.subInput.value = ''; });

  /* ---------- screenshot ---------- */
  function screenshot() {
    if (!video.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = video.videoWidth; c.height = video.videoHeight;
    const ctx = c.getContext('2d');
    ctx.filter = video.style.filter || 'none';
    if (ui.mirror.checked) { ctx.translate(c.width, 0); ctx.scale(-1, 1); }
    ctx.drawImage(video, 0, 0);
    try {
      c.toBlob((blob) => {
        const a = document.createElement('a');
        const base = (playlist[index]?.name || 'video').replace(/\.[^.]+$/, '');
        a.download = `${base}_${fmt(video.currentTime).replace(/:/g, '-')}.png`;
        a.href = URL.createObjectURL(blob);
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        osd('Screenshot saved');
      });
    } catch { osd('Screenshot blocked (cross-origin video)'); }
  }
  ui.shot.addEventListener('click', screenshot);

  /* ---------- views ---------- */
  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else player.requestFullscreen?.().catch(() => {});
  }
  async function togglePiP() {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (document.pictureInPictureEnabled) await video.requestPictureInPicture();
      else osd('PiP not supported');
    } catch { osd('PiP unavailable'); }
  }
  function toggleTheater() {
    layout.classList.toggle('theater');
    ui.theater.classList.toggle('active', layout.classList.contains('theater'));
  }
  ui.fs.addEventListener('click', toggleFullscreen);
  ui.pip.addEventListener('click', togglePiP);
  ui.theater.addEventListener('click', toggleTheater);
  ui.playlistBtn.addEventListener('click', () => layout.classList.toggle('no-playlist'));
  document.addEventListener('fullscreenchange', () => {
    ui.fs.classList.toggle('active', !!document.fullscreenElement);
  });

  /* ---------- auto-hide controls ---------- */
  let idleTimer;
  function wake() {
    player.classList.remove('idle', 'hide-cursor');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (!video.paused && !ui.menu.classList.contains('open')) player.classList.add('idle', 'hide-cursor');
    }, 2500);
  }
  player.addEventListener('mousemove', wake);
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
  video.addEventListener('loadedmetadata', () => { ui.duration.textContent = fmt(video.duration); updateProgress(); video.playbackRate = store.get('speed', 1); });
  video.addEventListener('volumechange', updateVolumeUI);
  video.addEventListener('waiting', () => player.classList.add('loading'));
  video.addEventListener('canplay', () => player.classList.remove('loading'));
  video.addEventListener('playing', () => player.classList.remove('loading'));
  video.addEventListener('ended', () => {
    saveProgress();
    if (ui.autoplayNext.checked && index < playlist.length - 1) load(index + 1, true);
  });
  video.addEventListener('error', () => {
    player.classList.remove('loading');
    if (video.getAttribute('src')) osd('Cannot play this file/format');
  });
  video.addEventListener('click', togglePlay);
  video.addEventListener('dblclick', toggleFullscreen);

  /* ---------- buttons ---------- */
  ui.play.addEventListener('click', togglePlay);
  ui.next.addEventListener('click', next);
  ui.prev.addEventListener('click', prev);
  ui.back.addEventListener('click', () => seekBy(-10));
  ui.fwd.addEventListener('click', () => seekBy(10));
  ui.shuffle.addEventListener('click', () => {
    const cur = playlist[index];
    for (let i = playlist.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [playlist[i], playlist[j]] = [playlist[j], playlist[i]];
    }
    index = playlist.indexOf(cur);
    persistPlaylist(); renderPlaylist(); osd('Shuffled');
  });
  let clearArmed = 0;
  ui.clear.addEventListener('click', () => {
    if (!playlist.length) return;
    if (Date.now() - clearArmed > 2500) { clearArmed = Date.now(); osd('Click 🗑 again to clear'); return; }
    clearArmed = 0;
    playlist.forEach((i) => i.isFile && URL.revokeObjectURL(i.src));
    playlist = []; index = -1;
    video.removeAttribute('src'); video.load();
    previewVideo.removeAttribute('src');
    player.classList.remove('has-video');
    document.title = 'NovaPlayer — Video Player';
    persistPlaylist(); renderPlaylist();
  });

  /* ---------- input: files, URL, drag&drop ---------- */
  ui.fileInput.addEventListener('change', () => { addFiles(ui.fileInput.files); ui.fileInput.value = ''; });
  ui.urlForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const url = ui.urlInput.value.trim();
    if (url) { addUrl(url); ui.urlInput.value = ''; }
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
    addFiles(e.dataTransfer.files);
  });

  /* ---------- keyboard ---------- */
  ui.closeHelp.addEventListener('click', () => ui.help.classList.remove('open'));
  ui.help.addEventListener('click', (e) => { if (e.target === ui.help) ui.help.classList.remove('open'); });

  document.addEventListener('keydown', (e) => {
    const tag = e.target.tagName;
    if (tag === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    const handled = () => { e.preventDefault(); wake(); };

    if (e.shiftKey && (k === 'N' || k === 'n')) { handled(); next(); return; }
    if (e.shiftKey && (k === 'P' || k === 'p')) { handled(); prev(); return; }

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
      case 'c': case 'C': handled(); toggleCC(); break;
      case 'r': case 'R': handled(); toggleLoop(); break;
      case 'b': case 'B': handled(); cycleAB(); break;
      case 's': case 'S': handled(); screenshot(); break;
      case '<': handled(); setSpeed(video.playbackRate - 0.25); break;
      case '>': handled(); setSpeed(video.playbackRate + 0.25); break;
      case ',': if (video.paused) { handled(); video.currentTime = Math.max(0, video.currentTime - 1 / 30); } break;
      case '.': if (video.paused) { handled(); video.currentTime = Math.min(video.duration || 0, video.currentTime + 1 / 30); } break;
      case '?': handled(); ui.help.classList.toggle('open'); break;
      case 'Escape': ui.help.classList.remove('open'); ui.menu.classList.remove('open'); break;
      default:
        if (/^[0-9]$/.test(k) && isFinite(video.duration)) { handled(); video.currentTime = video.duration * (+k / 10); }
    }
  });

  /* ---------- media session (hardware keys / lock screen) ---------- */
  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession;
    const set = (a, f) => { try { ms.setActionHandler(a, f); } catch { /* unsupported */ } };
    set('play', () => video.play());
    set('pause', () => video.pause());
    set('previoustrack', prev);
    set('nexttrack', next);
    set('seekbackward', () => seekBy(-10));
    set('seekforward', () => seekBy(10));
  }

  window.addEventListener('beforeunload', saveProgress);

  /* ---------- restore settings ---------- */
  video.volume = store.get('volume', 1);
  video.muted = store.get('muted', false);
  ui.autoplayNext.checked = store.get('autoplayNext', true);
  ui.fit.value = store.get('fit', 'contain');
  video.style.objectFit = ui.fit.value;
  ui.speed.value = String(store.get('speed', 1));
  updateVolumeUI();
  updatePlayState();
  renderPlaylist();
  if (playlist.length) load(0, false);
})();
