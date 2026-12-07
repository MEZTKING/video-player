/* Bookmarks: save moments (with a thumbnail) per video, shown on the seek bar and in the side panel. */
(() => {
  'use strict';
  const { ui, store, fmt, osd, on, video } = Nova;

  let marks = []; // [{ t, label, thumb? }]
  const key = () => { const it = Nova.current(); return it ? 'marks:' + it.key : null; };
  const save = () => { const k = key(); if (k) { marks.length ? store.set(k, marks) : store.del(k); } };

  function thumbnail() {
    try {
      if (!video.videoWidth) return null;
      return Nova.frameCanvas(128).toDataURL('image/jpeg', 0.6);
    } catch { return null; } // cross-origin video
  }

  function add() {
    if (!Nova.current() || !video.duration) { osd('Open a video first'); return; }
    const t = Math.round(video.currentTime * 10) / 10;
    if (marks.some((m) => Math.abs(m.t - t) < 1)) { osd('Already bookmarked'); return; }
    marks.push({ t, label: 'Bookmark at ' + fmt(t), thumb: thumbnail() });
    marks.sort((a, b) => a.t - b.t);
    save();
    render();
    osd('🔖 Bookmarked ' + fmt(t));
  }

  // Markers on the seek bar depend on the video's length; the list (with its thumbnails) does not.
  let shownMarks = '';
  function renderMarks() {
    const d = video.duration;
    const html = isFinite(d) && d > 0
      ? marks.map((m) => `<i style="left:${(m.t / d) * 100}%"></i>`).join('')
      : '';
    if (html !== shownMarks) { shownMarks = html; ui.bookmarkMarks.innerHTML = html; }
  }
  function render() {
    renderMarks();
    const list = ui.bookmarkList;
    list.innerHTML = '';
    marks.forEach((m, i) => {
      const li = document.createElement('li');
      li.innerHTML = `<div class="mthumb"></div>
        <div class="mbody"><span class="stamp">${fmt(m.t)}</span><span class="name" contenteditable="plaintext-only" spellcheck="false"></span></div>
        <button class="rm" title="Delete">✕</button>`;
      if (m.thumb) {
        const img = new Image();
        img.src = m.thumb;
        img.alt = '';
        li.querySelector('.mthumb').appendChild(img);
      }
      const name = li.querySelector('.name');
      if (name.contentEditable !== 'plaintext-only') name.contentEditable = 'true'; // older Firefox/Safari
      name.textContent = m.label;
      name.addEventListener('click', (e) => e.stopPropagation());
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); name.blur(); } });
      name.addEventListener('blur', () => { m.label = name.textContent.trim() || 'Bookmark at ' + fmt(m.t); save(); });
      li.querySelector('.rm').addEventListener('click', (e) => { e.stopPropagation(); marks.splice(i, 1); save(); render(); });
      li.addEventListener('click', () => { Nova.seekTo(m.t); video.play().catch(() => {}); });
      list.appendChild(li);
    });
  }

  ui.bookmarkBtn.addEventListener('click', add);
  ui.bookmarkAddBtn.addEventListener('click', add);
  let clearArmed = 0;
  ui.bookmarkClearBtn.addEventListener('click', () => {
    if (!marks.length) return;
    if (Date.now() - clearArmed > 2500) { clearArmed = Date.now(); osd('Click Clear again to delete all bookmarks'); return; }
    marks = []; save(); render();
  });
  Nova.keymap['shift+b'] = add;

  Nova.previewLabelers.push((t) => {
    const d = video.duration || 1;
    const m = marks.find((x) => Math.abs(x.t - t) < d * 0.008);
    return m ? '🔖 ' + m.label : '';
  });

  on('itemchange', () => { const k = key(); marks = k ? store.get(k, []) : []; render(); });
  on('duration', renderMarks);
})();
