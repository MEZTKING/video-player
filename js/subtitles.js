/* Subtitles: load .srt/.vtt, pick a track, style it, and shift its timing.
   Cues are drawn in our own overlay (not the browser's), so styling is identical in every browser
   and the text moves up out of the way of the control bar. */
(() => {
  'use strict';
  const { ui, store, osd, on, video, player } = Nova;

  const ours = [];                 // <track> elements we created for the current video
  const original = new WeakMap();  // cue -> [start, end] before offset
  let offset = 0;
  let active = null;               // the TextTrack being displayed, or null
  let lastShown = null;

  const overlay = document.createElement('div');
  overlay.className = 'sub-overlay';
  overlay.setAttribute('aria-live', 'polite');
  player.insertBefore(overlay, ui.controls);

  const isSubs = (t) => t.kind === 'subtitles' || t.kind === 'captions';
  const subTracks = () => [...video.textTracks].filter(isSubs);

  /* ---------- drawing ---------- */
  function draw() {
    overlay.textContent = '';
    if (!active || !active.activeCues) return;
    const cues = [...active.activeCues].sort((a, b) => a.startTime - b.startTime);
    for (const cue of cues) {
      const line = document.createElement('div');
      const span = document.createElement('span');
      // getCueAsHTML() is the browser's own WebVTT parser output: only <b>, <i>, <u>, <ruby> etc.
      if (typeof cue.getCueAsHTML === 'function') span.appendChild(cue.getCueAsHTML());
      else span.textContent = cue.text;
      line.appendChild(span);
      overlay.appendChild(line);
    }
  }
  const onCue = () => draw();

  /* ---------- loading ---------- */
  const srtToVtt = (srt) => 'WEBVTT\n\n' + srt
    .replace(/^\uFEFF/, '').replace(/\r+/g, '')
    .replace(/^\d+\s*\n(?=[\d:,.]+\s*-->)/gm, '')
    .replace(/(\d\d:\d\d:\d\d),(\d\d\d)/g, '$1.$2')
    .replace(/<\/?font[^>]*>/gi, '')
    .trim();

  async function loadFile(file) {
    if (!Nova.current()) { osd('Open a video first, then add subtitles'); return; }
    let text = await file.text();
    if (!/^\uFEFF?WEBVTT/.test(text.trimStart())) text = srtToVtt(text);
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = file.name.replace(/\.(srt|vtt)$/i, '');
    const lang = file.name.match(/[._-]([a-z]{2,3})\.(srt|vtt)$/i);
    track.srclang = lang ? lang[1].toLowerCase() : 'und';
    track.src = URL.createObjectURL(new Blob([text], { type: 'text/vtt' }));
    video.appendChild(track);
    ours.push(track);
    track.addEventListener('load', () => { applyOffset(); draw(); }, { once: true });
    select(track.track);
    osd('Subtitles: ' + track.label);
  }

  on('subtitlefile', loadFile);
  ui.subInput.addEventListener('change', () => { if (ui.subInput.files[0]) loadFile(ui.subInput.files[0]); ui.subInput.value = ''; });
  ui.subLoadBtn.addEventListener('click', () => ui.subInput.click());

  on('beforeload', () => {
    select(null);
    while (ours.length) { const t = ours.pop(); URL.revokeObjectURL(t.src); t.remove(); }
    offset = 0;
    updateOffsetUI();
    refresh();
  });

  /* ---------- track selection ---------- */
  function select(track) {
    if (active) active.removeEventListener('cuechange', onCue);
    active = track;
    // 'hidden' loads cues and fires cuechange without the browser drawing them.
    for (const t of subTracks()) t.mode = t === track ? 'hidden' : 'disabled';
    if (track) { lastShown = track; track.addEventListener('cuechange', onCue); }
    draw();
    refresh();
  }
  function toggle() {
    const tracks = subTracks();
    if (!tracks.length) { osd('No subtitles — load a .srt or .vtt file'); ui.subInput.click(); return; }
    if (active) { select(null); osd('Subtitles off'); }
    else { select(tracks.includes(lastShown) ? lastShown : tracks[tracks.length - 1]); osd('Subtitles on'); }
  }
  function refresh() {
    const tracks = subTracks();
    // Tracks that streams add switch themselves to 'showing'; take them over so we draw them.
    const native = tracks.find((t) => t.mode === 'showing');
    if (native && native !== active) { select(native); return; }
    ui.subTrack.innerHTML = '<option value="">None</option>' +
      tracks.map((t, i) => `<option value="${i}">${Nova.escapeHtml(t.label || t.language || 'Track ' + (i + 1))}</option>`).join('');
    ui.subTrack.value = active ? String(tracks.indexOf(active)) : '';
    ui.ccBtn.classList.toggle('active', !!active);
  }
  ui.subTrack.addEventListener('change', () => {
    const tracks = subTracks();
    select(ui.subTrack.value === '' ? null : tracks[+ui.subTrack.value]);
  });
  ui.ccBtn.addEventListener('click', toggle);
  ui.subToggleBtn.addEventListener('click', toggle);
  video.textTracks.addEventListener('addtrack', () => setTimeout(refresh));
  video.textTracks.addEventListener('removetrack', refresh);
  video.textTracks.addEventListener('change', () => setTimeout(refresh));
  Nova.keymap['c'] = toggle;

  /* ---------- timing offset ---------- */
  function applyOffset() {
    for (const t of subTracks()) {
      for (const cue of t.cues || []) {
        if (!original.has(cue)) original.set(cue, [cue.startTime, cue.endTime]);
        const [s, e] = original.get(cue);
        cue.startTime = Math.max(0, s + offset);
        cue.endTime = Math.max(0, e + offset);
      }
    }
  }
  function updateOffsetUI() { ui.subOffsetOut.textContent = (offset > 0 ? '+' : '') + offset.toFixed(1) + 's'; }
  function shift(d) {
    offset = Math.round((offset + d) * 10) / 10;
    applyOffset();
    updateOffsetUI();
    osd('Subtitle timing ' + (offset > 0 ? '+' : '') + offset.toFixed(1) + 's');
  }
  ui.subEarlier.addEventListener('click', () => shift(-0.1));
  ui.subLater.addEventListener('click', () => shift(0.1));
  Nova.keymap['z'] = () => shift(-0.1);
  Nova.keymap['x'] = () => shift(0.1);

  /* ---------- styling ---------- */
  const defaults = { size: 100, color: '#ffffff', bg: 0.65, font: 'system-ui, sans-serif', shadow: true };
  let style = { ...defaults, ...store.get('subStyle', {}) };

  function applyStyle() {
    // Size follows the video's height (like TV subtitles), scaled by the user's setting.
    const px = Math.max(12, Math.round((player.clientHeight || 360) * 0.042 * style.size / 100));
    const s = overlay.style;
    s.setProperty('--sub-size', px + 'px');
    s.setProperty('--sub-color', style.color);
    s.setProperty('--sub-bg', `rgba(0,0,0,${style.bg})`);
    s.setProperty('--sub-font', style.font);
    s.setProperty('--sub-shadow', style.shadow ? '0 0 3px #000, 0 0 3px #000, 1px 1px 2px #000' : 'none');
    ui.subSize.value = style.size; ui.subSizeOut.textContent = style.size + '%';
    ui.subColor.value = style.color;
    ui.subBg.value = style.bg; ui.subBgOut.textContent = Math.round(style.bg * 100) + '%';
    ui.subFont.value = style.font;
    ui.subShadow.checked = style.shadow;
  }
  const bind = (el, prop, conv = (v) => v) => el.addEventListener('input', () => {
    style[prop] = conv(el.type === 'checkbox' ? el.checked : el.value);
    applyStyle();
    store.set('subStyle', style);
  });
  bind(ui.subSize, 'size', Number);
  bind(ui.subColor, 'color');
  bind(ui.subBg, 'bg', Number);
  bind(ui.subFont, 'font');
  bind(ui.subShadow, 'shadow');
  ui.subReset.addEventListener('click', () => {
    style = { ...defaults }; applyStyle(); store.set('subStyle', style);
    offset = 0; applyOffset(); updateOffsetUI();
    osd('Subtitle style reset');
  });

  new ResizeObserver(applyStyle).observe(player);
  applyStyle();
  updateOffsetUI();
})();
