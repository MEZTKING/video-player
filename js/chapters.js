/* Chapters: per-video chapter list, markers on the seek bar, import from WebVTT/text, navigation keys. */
(() => {
  'use strict';
  const { ui, store, fmt, parseTime, osd, on, video, escapeHtml } = Nova;

  let chapters = []; // [{ t, title }] sorted by t
  const key = () => { const it = Nova.current(); return it ? 'chapters:' + it.key : null; };

  const save = () => { const k = key(); if (k) { chapters.length ? store.set(k, chapters) : store.del(k); } };
  const sort = () => chapters.sort((a, b) => a.t - b.t);

  function currentChapter(t = video.currentTime) {
    let cur = null;
    for (const c of chapters) { if (c.t <= t + 0.01) cur = c; else break; }
    return cur;
  }

  // Markers on the seek bar depend on the video's length; the list in the side panel does not.
  let shownMarks = '';
  function renderMarks() {
    const d = video.duration;
    const html = isFinite(d) && d > 0
      ? chapters.filter((c) => c.t > 0).map((c) => `<i style="left:${(c.t / d) * 100}%"></i>`).join('')
      : '';
    if (html !== shownMarks) { shownMarks = html; ui.chapterMarks.innerHTML = html; }
  }
  function render() {
    renderMarks();
    const list = ui.chapterList;
    list.innerHTML = '';
    const cur = currentChapter();
    chapters.forEach((c, i) => {
      const li = document.createElement('li');
      li.className = c === cur ? 'current' : '';
      li.innerHTML = `<span class="stamp">${fmt(c.t)}</span><span class="name" contenteditable="plaintext-only" spellcheck="false"></span><button class="rm" title="Delete">✕</button>`;
      const name = li.querySelector('.name');
      if (name.contentEditable !== 'plaintext-only') name.contentEditable = 'true'; // older Firefox/Safari
      name.textContent = c.title;
      name.addEventListener('click', (e) => e.stopPropagation());
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); name.blur(); } });
      name.addEventListener('blur', () => { c.title = name.textContent.trim() || 'Chapter ' + (i + 1); save(); updateLabel(); });
      li.querySelector('.rm').addEventListener('click', (e) => { e.stopPropagation(); chapters.splice(i, 1); save(); render(); });
      li.addEventListener('click', () => { Nova.seekTo(c.t); video.play().catch(() => {}); });
      list.appendChild(li);
    });
    updateLabel();
  }

  let lastLabel = null;
  function updateLabel() {
    const c = currentChapter();
    const text = c ? '· ' + c.title : '';
    if (text !== lastLabel) {
      lastLabel = text;
      ui.chapterLabel.textContent = text;
      ui.chapterList.querySelectorAll('li').forEach((li, i) => li.classList.toggle('current', chapters[i] === c));
    }
  }

  function setChapters(list, merge) {
    chapters = merge ? chapters.concat(list) : list;
    sort();
    save();
    render();
  }

  /* ---------- parsers ---------- */
  function parseVtt(text) {
    const out = [];
    const re = /((?:\d+:)?\d{1,2}:\d{2}[.,]\d{3})\s*-->\s*(?:\d+:)?\d{1,2}:\d{2}[.,]\d{3}[^\n]*\n([^\n]+)/g;
    let m;
    while ((m = re.exec(text.replace(/\r/g, '')))) out.push({ t: parseTime(m[1]), title: m[2].trim() });
    return out;
  }
  function parseLines(text) {
    const out = [];
    for (const raw of text.split(/\r?\n/)) {
      const m = raw.trim().match(/^\(?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)\)?\s*[-–—:|]?\s*(.*)$/);
      if (m) out.push({ t: parseTime(m[1]), title: m[2].trim() || 'Chapter' });
    }
    return out.filter((c) => isFinite(c.t));
  }
  const parseAny = (text) => (/-->/.test(text) ? parseVtt(text) : parseLines(text));

  /* ---------- UI ---------- */
  ui.chapterForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!Nova.current()) { osd('Open a video first'); return; }
    const t = Math.round(video.currentTime * 10) / 10;
    const title = ui.chapterName.value.trim() || 'Chapter ' + (chapters.length + 1);
    setChapters([{ t, title }], true);
    ui.chapterName.value = '';
    osd('Chapter added at ' + fmt(t));
  });
  ui.chapterImportBtn.addEventListener('click', () => ui.chapterInput.click());
  ui.chapterInput.addEventListener('change', async () => {
    const f = ui.chapterInput.files[0];
    ui.chapterInput.value = '';
    if (!f || !Nova.current()) return;
    const list = parseAny(await f.text());
    if (!list.length) { osd('No chapters found in that file'); return; }
    setChapters(list, false);
    osd(list.length + ' chapters imported');
  });
  ui.chapterPasteBtn.addEventListener('click', () => {
    ui.chapterPasteBox.hidden = !ui.chapterPasteBox.hidden;
    if (!ui.chapterPasteBox.hidden) {
      ui.chapterText.value = chapters.map((c) => fmt(c.t) + ' ' + c.title).join('\n');
      ui.chapterText.focus();
    }
  });
  ui.chapterApply.addEventListener('click', () => {
    if (!Nova.current()) { osd('Open a video first'); return; }
    const list = parseAny(ui.chapterText.value);
    setChapters(list, false);
    ui.chapterPasteBox.hidden = true;
    osd(list.length + ' chapters set');
  });
  ui.chapterCopyBtn.addEventListener('click', async () => {
    const text = chapters.map((c) => fmt(c.t) + ' ' + c.title).join('\n');
    if (!text) { osd('No chapters to copy'); return; }
    try { await navigator.clipboard.writeText(text); osd('Chapters copied'); } catch { osd('Copy blocked by the browser'); }
  });
  let clearArmed = 0;
  ui.chapterClearBtn.addEventListener('click', () => {
    if (!chapters.length) return;
    if (Date.now() - clearArmed > 2500) { clearArmed = Date.now(); osd('Click Clear again to delete all chapters'); return; }
    setChapters([], false);
  });

  /* ---------- navigation ---------- */
  function jump(dir) {
    if (!chapters.length) { Nova.seekBy(dir * 30); return; }
    const t = video.currentTime;
    let target;
    if (dir > 0) target = chapters.find((c) => c.t > t + 0.5);
    else {
      const cur = currentChapter(t);
      // Like a CD player: go to the start of this chapter first, then the one before.
      target = cur && t - cur.t > 2 ? cur : [...chapters].reverse().find((c) => c.t < t - 2);
    }
    if (target) { Nova.seekTo(target.t); osd(target.title); } else osd(dir > 0 ? 'Last chapter' : 'First chapter');
  }
  Nova.keymap['shift+arrowright'] = () => jump(1);
  Nova.keymap['shift+arrowleft'] = () => jump(-1);

  Nova.previewLabelers.push((t) => currentChapter(t)?.title || '');

  /* ---------- lifecycle ---------- */
  on('itemchange', () => { const k = key(); chapters = k ? store.get(k, []) : []; lastLabel = null; render(); });
  on('duration', () => { renderMarks(); updateLabel(); });
  video.addEventListener('timeupdate', updateLabel);

  // Chapters embedded in WebVTT tracks (kind="chapters") are picked up automatically.
  video.textTracks.addEventListener('addtrack', (e) => {
    const tr = e.track;
    if (tr.kind !== 'chapters') return;
    tr.mode = 'hidden';
    setTimeout(() => {
      if (!tr.cues?.length || chapters.length) return;
      setChapters([...tr.cues].map((c) => ({ t: c.startTime, title: c.text })), false);
    }, 500);
  });

  Nova.chapters = { get list() { return chapters; }, set: setChapters, parse: parseAny, jump, escapeHtml };
})();
