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
  // Cue text must not contain blank lines (they end the cue) or "-->" (it reads as a new time line).
  const cueText = (t) => t.replace(/-->/g, '→').split('\n').map((l) => l.trimEnd()).filter((l) => l.trim()).join('\n');
  // "1:02:03,5" / "02:03.45" / "1:02:03.456" -> "01:02:03.456"
  const stamp = (t) => {
    const m = String(t).trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/);
    if (!m) return null;
    return `${(m[1] || '0').padStart(2, '0')}:${m[2].padStart(2, '0')}:${m[3].padStart(2, '0')}.${((m[4] || '') + '000').slice(0, 3)}`;
  };
  const TIME_LINE = /^\s*((?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)\s*-->\s*((?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)(.*)$/;
  function srtToVtt(srt) {
    const lines = srt.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
    const cues = [];
    let cur = null;
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(TIME_LINE);
      if (m) {
        const a = stamp(m[1]), b = stamp(m[2]);
        cur = a && b ? { head: `${a} --> ${b}`, text: [] } : null;
        if (cur) cues.push(cur);
        continue;
      }
      if (!cur) continue;
      // A bare number followed by a time line is the next cue's counter, not text.
      if (/^\s*\d+\s*$/.test(lines[i]) && TIME_LINE.test(lines[i + 1] || '')) continue;
      cur.text.push(lines[i]);
    }
    return 'WEBVTT\n\n' + cues.map((c) => {
      // {\an8}-style override tags and <font> are not WebVTT.
      const text = cueText(c.text.join('\n').replace(/\{\\[^}]*\}/g, '').replace(/<\/?font[^>]*>/gi, ''));
      return text ? c.head + '\n' + text : '';
    }).filter(Boolean).join('\n\n');
  }

  /* ---------- other subtitle formats ---------- */
  const assTime = (t) => {
    const m = String(t || '').trim().match(/^(\d+):(\d\d):(\d\d)[.,](\d+)$/);
    if (!m) return null;
    const frac = (m[4] + '00').slice(0, 3);
    return `${m[1].padStart(2, '0')}:${m[2]}:${m[3]}.${frac}`;
  };
  function assToVtt(text) {
    const out = [];
    let fields = null, inEvents = false;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (/^\[.*\]$/.test(line)) { inEvents = /^\[events\]$/i.test(line); continue; }
      if (!inEvents) continue;
      if (/^format\s*:/i.test(line)) { fields = line.slice(line.indexOf(':') + 1).split(',').map((f) => f.trim().toLowerCase()); continue; }
      if (!/^dialogue\s*:/i.test(line) || !fields) continue;
      const parts = line.slice(line.indexOf(':') + 1).split(',');
      const textIdx = fields.indexOf('text');
      if (textIdx < 0) continue;
      const body = parts.slice(textIdx).join(',');
      const start = assTime(parts[fields.indexOf('start')] || ''), end = assTime(parts[fields.indexOf('end')] || '');
      if (!start || !end || /\{[^}]*\\p[1-9]/.test(body)) continue; // skip vector drawings
      const clean = cueText(body.replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' '));
      if (clean) out.push({ start, end, text: clean });
    }
    out.sort((a, b) => a.start.localeCompare(b.start));
    return 'WEBVTT\n\n' + out.map((c) => `${c.start} --> ${c.end}\n${c.text}`).join('\n\n');
  }
  // YouTube .sbv: "0:00:01.000,0:00:04.000" followed by text lines.
  const sbvToVtt = (text) => 'WEBVTT\n\n' + text.replace(/\r/g, '').trim().split(/\n{2,}/).map((block) => {
    const [times, ...lines] = block.split('\n');
    const [a, b] = String(times || '').split(',');
    const start = stamp(a), end = stamp(b);
    const body = cueText(lines.join('\n'));
    return start && end && body ? `${start} --> ${end}\n${body}` : ''; // anything that isn't a timed block is skipped
  }).filter(Boolean).join('\n\n');

  function toVtt(text, name) {
    const t = text.replace(/^\uFEFF/, '');
    if (/^WEBVTT/.test(t.trimStart())) return t;
    if (/\.(ass|ssa)$/i.test(name) || /^\s*\[Script Info\]/i.test(t)) return assToVtt(t);
    if (/\.sbv$/i.test(name) || /^\d+:\d\d:\d\d\.\d+,\d+:\d\d:\d\d\.\d+/m.test(t) && !/-->/.test(t)) return sbvToVtt(t);
    return srtToVtt(t);
  }

  /* ---------- text encodings ---------- */
  // Older subtitle files are often not UTF-8. Guess from the browser's language, or let the user pick.
  const LANG_ENC = { ru: 'windows-1251', uk: 'windows-1251', bg: 'windows-1251', sr: 'windows-1251', ar: 'windows-1256', fa: 'windows-1256', ur: 'windows-1256',
    el: 'windows-1253', he: 'windows-1255', tr: 'windows-1254', th: 'windows-874', vi: 'windows-1258', zh: 'gbk', 'zh-tw': 'big5', 'zh-hk': 'big5',
    ja: 'shift_jis', ko: 'euc-kr', pl: 'windows-1250', cs: 'windows-1250', sk: 'windows-1250', hu: 'windows-1250', ro: 'windows-1250', hr: 'windows-1250', sl: 'windows-1250' };
  function guessEncoding() {
    const l = (navigator.language || 'en').toLowerCase();
    return LANG_ENC[l] || LANG_ENC[l.split('-')[0]] || 'windows-1252';
  }
  const CANDIDATES = ['windows-1252', 'windows-1251', 'windows-1256', 'windows-1253', 'windows-1255', 'windows-1254',
    'windows-1250', 'windows-874', 'windows-1258', 'gbk', 'big5', 'shift_jis', 'euc-kr'];
  // The detection tables are only built when a non-Unicode subtitle file actually turns up.
  let SCRIPTS = null, COMMON = null;
  function buildTables() {
    SCRIPTS = [['Cyrillic', /\p{Script=Cyrillic}/u], ['Arabic', /\p{Script=Arabic}/u], ['Greek', /\p{Script=Greek}/u],
      ['Hebrew', /\p{Script=Hebrew}/u], ['Thai', /\p{Script=Thai}/u], ['Hangul', /\p{Script=Hangul}/u],
      ['Japanese', /[\p{Script=Hiragana}\p{Script=Katakana}]/u], ['Han', /\p{Script=Han}/u], ['Latin', /\p{Script=Latin}/u]];
    COMMON = Object.fromEntries(Object.entries({
      Cyrillic: 'оеаинтсрвлкмдпу',
      Greek: 'αοετινσκρπυμλη',
      Arabic: 'اليمونهرتبعدفة',
      Hebrew: 'יוהלמארתבנשעכ',
      Thai: 'านรอกเงมยลดวท',
      Han: '的一是不了人我在有他这中大来上国个到说们为子和你地出道也时年得就那要下以生会自着去之过家学对可她里后小么心多天而能好都然没日于起还发成事只作当想看文无开手十用主行方又如前所本见经头面公同三已老从动两长知民样现分将外但身些与高意进把法此实回二理点月明其种声全工己话儿者向情部正名定女问力机给等几很最间新什打便位因重被走电四第门相次东海口使教西再平真听世气信北少关并内加化由却代产入先山五太水万市眼体别处总才场师书比住员九笑性通目报立马命张活难神数件安表原车白应路期叫死常提感金何更反合放做系计或司利受光王果亲界及今京务制解各任至清物台象记边共风战这們個來說國為時對會過還後裡麼點開現當經學發無樣與進實種兩長問頭見電話字幕你好世界',
      Japanese: 'のにはをたがでてとしれさいうかるすなこんっくまもよりらあおけ',
      Hangul: '이다는의에하고가을지서요니습한기로사도시대리자를해인게어정아수나구일그있없세안막입',
      Latin: 'éèàçêâôîûùëïüöäßñáíóúãõåøæœłśćźżęąčšžřěůőűğışţăđ',
    }).map(([k, v]) => [k, new Set(v)]));
  }
  // How believable is this decoding? Wrong encodings give replacement characters, mixed scripts,
  // stray symbols, or (for Cyrillic/Greek) far too many capital letters.
  function plausibility(text) {
    if (!SCRIPTS) buildTables();
    const sample = text.slice(0, 20000);
    const bad = (sample.match(/\uFFFD/g) || []).length;
    const letters = sample.match(/\p{L}/gu) || [];
    const wide = letters.filter((c) => c.charCodeAt(0) > 127);
    if (!wide.length) return bad ? 0 : 1;
    const counts = {};
    for (const c of wide) {
      const sc = (SCRIPTS.find(([, re]) => re.test(c)) || ['Other'])[0];
      counts[sc] = (counts[sc] || 0) + 1;
    }
    let [top, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    if (top === 'Japanese') n += counts.Han || 0;
    // Real text is full of its language's most common letters; a wrong code page gives random ones.
    const common = COMMON[top];
    const base = (c) => (top === 'Greek' ? c.toLowerCase().normalize('NFD')[0] : c.toLowerCase());
    const commonRatio = common ? wide.filter((c) => common.has(base(c))).length / wide.length : 0.2;
    let score = (n / wide.length) * 0.4 + commonRatio;
    // A word that mixes plain Latin letters with another script ("très" → "tr่s") is a sure sign of a wrong guess.
    const words = sample.match(/\p{L}+/gu) || [];
    const mixed = words.filter((w) => /[a-z]/i.test(w) && /[^\u0000-\u024F]/.test(w)).length;
    score -= (mixed / Math.max(1, words.length)) * 3;
    const symbols = (sample.match(/[\u0080-\u00BF\u02C0-\u02FF\u2020-\u203A]/g) || []).length;
    score -= (symbols / wide.length) * 0.5 + (bad / Math.max(1, letters.length)) * 10;
    if (top === 'Latin' && wide.length / letters.length > 0.3) score *= 0.3; // "Ã©Ã¨" style mojibake
    if (top === 'Latin') score += 0.3; // accented Latin is the most common case of all
    if (top === 'Cyrillic' || top === 'Greek') {
      const upper = wide.filter((c) => c !== c.toLowerCase()).length;
      if (upper / wide.length > 0.45) score *= 0.5;
    }
    return score;
  }
  let lastGuess = null;
  function decode(buf, enc) {
    const b = new Uint8Array(buf);
    if (enc && enc !== 'auto') { try { return new TextDecoder(enc).decode(b); } catch { /* unknown label */ } }
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { /* not UTF-8 */ }
    const preferred = guessEncoding();
    let best = null;
    for (const label of [preferred, ...CANDIDATES.filter((c) => c !== preferred)]) {
      let text;
      try { text = new TextDecoder(label).decode(b); } catch { continue; }
      const score = plausibility(text);
      if (!best || score > best.score + 0.02) best = { label, text, score };
    }
    lastGuess = best.label;
    return best.text;
  }

  const sources = new WeakMap(); // <track> -> original File, so it can be re-decoded
  async function loadFile(file, replace) {
    if (!Nova.current()) { osd('Open a video first, then add subtitles'); return; }
    let text;
    try { text = toVtt(decode(await file.arrayBuffer(), ui.subEncoding.value), file.name); } catch (err) {
      console.warn('[Nova] subtitle file could not be read', err);
      osd('Could not read that subtitle file', 2500);
      return;
    }
    if (!/-->/.test(text)) { osd('No subtitles found in that file'); return; }
    const guessed = lastGuess; lastGuess = null;
    if (replace) { const i = ours.indexOf(replace); if (i >= 0) ours.splice(i, 1); if (active === replace.track) select(null); URL.revokeObjectURL(replace.src); replace.remove(); }
    const track = document.createElement('track');
    sources.set(track, file);
    track.kind = 'subtitles';
    track.label = file.name.replace(/\.(srt|vtt|ass|ssa|sbv)$/i, '').replace(/\.([a-z]{2,3})$/i, '');
    const lang = file.name.match(/[._-]([a-z]{2,3})\.(srt|vtt|ass|ssa|sbv)$/i);
    track.srclang = lang ? lang[1].toLowerCase() : 'und';
    track.src = URL.createObjectURL(new Blob([text], { type: 'text/vtt' }));
    video.appendChild(track);
    ours.push(track);
    track.addEventListener('load', () => { applyOffset(); draw(); }, { once: true });
    select(track.track);
    const encName = guessed && [...ui.subEncoding.options].find((o) => o.value === guessed)?.text;
    osd('Subtitles: ' + track.label + (encName ? ` · ${encName}` : ''), encName ? 2500 : 1000);
  }
  // Garbled letters? Re-read the active subtitle file with another encoding.
  ui.subEncoding.addEventListener('change', () => {
    const el = ours.find((t) => t.track === active);
    if (el && sources.get(el)) loadFile(sources.get(el), el);
  });

  on('subtitlefile', (f) => loadFile(f));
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

  // Size follows the video's height (like TV subtitles), scaled by the user's setting.
  // Runs whenever the player is resized, so it only writes when the result changes.
  let playerHeight = 0, shownSize = '', shownIdleBottom = '';
  function applySize() {
    const size = Math.max(12, Math.round((Math.round(playerHeight) || 360) * 0.042 * style.size / 100)) + 'px';
    if (size !== shownSize) { shownSize = size; overlay.style.setProperty('--sub-size', size); }
    // Where the text rests once the controls have faded out: 5% of the player's height (see .sub-overlay in style.css).
    const idleBottom = ((playerHeight || 360) * 0.05).toFixed(2) + 'px';
    if (idleBottom !== shownIdleBottom) { shownIdleBottom = idleBottom; overlay.style.setProperty('--sub-idle-bottom', idleBottom); }
  }
  function applyStyle() {
    applySize();
    const s = overlay.style;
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

  // The observer reports the player's height after layout, so reading it never forces an extra layout pass.
  new ResizeObserver((entries) => {
    playerHeight = entries[entries.length - 1].contentRect.height;
    applySize();
  }).observe(player);
  applyStyle();
  updateOffsetUI();
})();
