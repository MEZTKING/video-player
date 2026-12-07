/* Export: save a range of the video as a .webm clip (MediaRecorder) or an animated GIF (built-in encoder). */
(() => {
  'use strict';
  const { ui, osd, video, fmt, download } = Nova;

  let busy = false;
  const setProgress = (p, text) => {
    ui.exportProgress.hidden = p === null;
    if (p !== null) ui.exportProgress.firstElementChild.style.width = Math.round(p * 100) + '%';
    ui.exportStatus.textContent = text || '';
  };
  const baseName = () => (Nova.current()?.name || 'video').replace(/\.[^.]+$/, '');

  function range(maxLen) {
    const { a, b } = Nova.getAB();
    const d = video.duration;
    let start, end;
    if (a !== null && b !== null) { start = a; end = b; }
    else { start = video.currentTime; end = Math.min(d, start + 5); }
    if (end - start > maxLen) end = start + maxLen;
    return { start, end };
  }
  const waitFor = (el, evt) => new Promise((res) => el.addEventListener(evt, res, { once: true }));
  // Like waitFor, but gives up (rejects) if the element reports an error or nothing happens in time.
  const waitMedia = (el, evt, ms = 15000) => new Promise((res, rej) => {
    const done = (fn, v) => { clearTimeout(timer); el.removeEventListener(evt, ok); el.removeEventListener('error', bad); fn(v); };
    const ok = () => done(res);
    const bad = () => done(rej, new Error('media error'));
    const timer = setTimeout(() => done(rej, new Error('timed out')), ms);
    el.addEventListener(evt, ok);
    el.addEventListener('error', bad);
  });

  /* ---------- .webm clip ---------- */
  async function saveClip() {
    if (busy) return;
    if (!Nova.current() || !isFinite(video.duration)) { osd('Open a video first'); return; }
    const capture = video.captureStream || video.mozCaptureStream;
    if (!capture || !window.MediaRecorder) { setProgress(null, 'Clip recording is not supported in this browser.'); return; }
    const { start, end } = range(120);
    if (end - start < 0.3) { setProgress(null, 'The range is too short.'); return; }

    let stream;
    try { stream = capture.call(video); } catch { setProgress(null, 'This video cannot be recorded (cross-origin source).'); return; }
    const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
      .find((m) => MediaRecorder.isTypeSupported(m)) || '';
    busy = true;
    const wasLoop = video.loop, rate = video.playbackRate;
    const chunks = [];
    let rec = null, tick = 0, onTime = null;
    try {
      video.loop = false;
      video.playbackRate = 1;
      video.pause();
      video.currentTime = start;
      await waitMedia(video, 'seeked');

      rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 6e6 } : undefined);
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      const done = waitFor(rec, 'stop');
      rec.start(250);
      ui.recBadge.classList.add('show');
      await video.play().catch(() => {});

      await new Promise((res) => {
        // Checked on a timer and on every time update: timers slow down in background tabs, and the end
        // must not be missed (an A-B repeat would jump back to the start and be recorded twice).
        const check = () => {
          if (video.currentTime >= end - 0.04 || video.paused || video.ended || video.error) { video.pause(); res(); return; }
          setProgress((video.currentTime - start) / (end - start), `Recording ${fmt(video.currentTime - start)} / ${fmt(end - start)}…`);
        };
        tick = setInterval(check, 30);
        onTime = check;
        video.addEventListener('timeupdate', check, true); // before the A-B repeat's own listener
        video.addEventListener('error', check);
        check();
      });
      video.pause();
      rec.stop();
      await done;
    } catch {
      setProgress(null, 'Could not record this clip.');
      return;
    } finally {
      clearInterval(tick);
      if (onTime) { video.removeEventListener('timeupdate', onTime, true); video.removeEventListener('error', onTime); }
      if (rec && rec.state !== 'inactive') { try { rec.stop(); } catch { /* ignore */ } }
      // Firefox keeps the video silent for as long as a captured stream is alive.
      for (const t of stream.getTracks()) { try { t.stop(); } catch { /* ignore */ } }
      ui.recBadge.classList.remove('show');
      video.loop = wasLoop;
      video.playbackRate = rate;
      busy = false;
    }

    const type = rec.mimeType || mime || 'video/webm';
    const blob = new Blob(chunks, { type });
    if (!blob.size) { setProgress(null, 'Could not record this clip.'); return; }
    const ext = type.includes('mp4') ? 'mp4' : 'webm';
    download(blob, `${baseName()}_${fmt(start).replace(/:/g, '-')}-${fmt(end).replace(/:/g, '-')}.${ext}`);
    setProgress(null, `Saved clip (${(blob.size / 1048576).toFixed(1)} MB).`);
    osd('Clip saved');
  }

  /* ---------- GIF encoder ---------- */
  // Fixed 6×7×6 colour cube (252 colours) + ordered dithering: fast and flicker-free between frames.
  const R = 6, G = 7, B = 6;
  const palette = new Uint8Array(256 * 3);
  for (let r = 0; r < R; r++) for (let g = 0; g < G; g++) for (let b = 0; b < B; b++) {
    const i = (r * G * B + g * B + b) * 3;
    palette[i] = Math.round((r * 255) / (R - 1));
    palette[i + 1] = Math.round((g * 255) / (G - 1));
    palette[i + 2] = Math.round((b * 255) / (B - 1));
  }
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16 - 0.5);

  // Dithered channel value -> palette step, worked out once for every (dither cell, 0–255 value) pair
  // instead of with floating-point maths for every pixel of every frame.
  let LUT = null;
  function buildLut() {
    const make = (levels, mul) => {
      const t = new Uint8Array(16 * 256);
      const step = 255 / (levels - 1);
      for (let c = 0; c < 16; c++) for (let v = 0; v < 256; v++) {
        t[(c << 8) | v] = Math.min(levels - 1, Math.max(0, Math.round(v / step + BAYER[c]))) * mul;
      }
      return t;
    };
    LUT = { r: make(R, G * B), g: make(G, B), b: make(B, 1) };
  }
  function quantize(rgba, w, h) {
    if (!LUT) buildLut();
    const { r: lr, g: lg, b: lb } = LUT;
    const out = new Uint8Array(w * h);
    for (let y = 0, p = 0, o = 0; y < h; y++) {
      const row = (y & 3) << 2;
      for (let x = 0; x < w; x++, p++, o += 4) {
        const c = (row | (x & 3)) << 8;
        out[p] = lr[c | rgba[o]] + lg[c | rgba[o + 1]] + lb[c | rgba[o + 2]];
      }
    }
    return out;
  }

  class ByteWriter {
    constructor() { this.buf = new Uint8Array(1 << 20); this.len = 0; }
    grow(extra) {
      if (this.len + extra <= this.buf.length) return;
      let size = this.buf.length * 2;
      while (size < this.len + extra) size *= 2;
      const n = new Uint8Array(size);
      n.set(this.buf.subarray(0, this.len));
      this.buf = n;
    }
    byte(b) {
      if (this.len === this.buf.length) this.grow(1);
      this.buf[this.len++] = b;
    }
    bytes(arr) { this.grow(arr.length); this.buf.set(arr, this.len); this.len += arr.length; }
    u16(v) { this.byte(v & 255); this.byte((v >> 8) & 255); }
    str(s) { for (let i = 0; i < s.length; i++) this.byte(s.charCodeAt(i)); }
    result() { return this.buf.subarray(0, this.len); }
  }

  // LZW dictionary: (prefix code, next pixel) -> code, in a flat table that is reused for every frame.
  // Each slot is stamped with the "generation" it was written in, so clearing the dictionary is a single increment.
  // The tables (6 MB) exist only while a GIF is being made.
  let lzwCodes = null, lzwStamp = null, lzwGen = 0;
  const lzwBlock = new Uint8Array(255);
  const freeLzwTables = () => { lzwCodes = lzwStamp = null; lzwGen = 0; };

  function lzw(w, indices, minCode) {
    const clear = 1 << minCode, eoi = clear + 1;
    let size = minCode + 1, next = eoi + 1;
    if (!lzwCodes) { lzwCodes = new Uint16Array(4096 << 8); lzwStamp = new Uint32Array(4096 << 8); lzwGen = 0; }
    if (lzwGen > 0xfffffff0) { lzwStamp.fill(0); lzwGen = 0; }
    let gen = ++lzwGen;
    const codes = lzwCodes, stamp = lzwStamp, block = lzwBlock;
    let blen = 0, acc = 0, nbits = 0;
    const flushBlock = () => { w.byte(blen); w.bytes(block.subarray(0, blen)); blen = 0; };
    const emit = (code) => {
      acc |= code << nbits; nbits += size;
      while (nbits >= 8) { block[blen++] = acc & 255; acc >>>= 8; nbits -= 8; if (blen === 255) flushBlock(); }
    };
    w.byte(minCode);
    emit(clear);
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = (prefix << 8) | k;
      if (stamp[key] === gen) { prefix = codes[key]; continue; }
      emit(prefix);
      if (next === 4096) { emit(clear); gen = ++lzwGen; size = minCode + 1; next = eoi + 1; }
      else { if (next >= (1 << size)) size++; stamp[key] = gen; codes[key] = next++; }
      prefix = k;
    }
    emit(prefix);
    emit(eoi);
    if (nbits > 0) { block[blen++] = acc & 255; if (blen === 255) flushBlock(); }
    if (blen) flushBlock();
    w.byte(0);
  }

  function gifStart(w, width, height) {
    w.str('GIF89a');
    w.u16(width); w.u16(height);
    w.byte(0xf7); w.byte(0); w.byte(0);   // global colour table, 256 entries
    w.bytes(palette);
    w.byte(0x21); w.byte(0xff); w.byte(11); w.str('NETSCAPE2.0'); w.byte(3); w.byte(1); w.u16(0); w.byte(0); // loop forever
  }
  function gifFrame(w, width, height, indices, delayCs) {
    w.byte(0x21); w.byte(0xf9); w.byte(4); w.byte(0); w.u16(delayCs); w.byte(0); w.byte(0);
    w.byte(0x2c); w.u16(0); w.u16(0); w.u16(width); w.u16(height); w.byte(0);
    lzw(w, indices, 8);
  }

  async function saveGif() {
    if (busy) return;
    const item = Nova.current();
    if (!item || !video.videoWidth) { osd('Open a video first'); return; }
    if (item.stream) { setProgress(null, 'GIF export works on files and direct video links, not streams. Try “Save clip”.'); return; }
    const fps = +ui.gifFps.value;
    const width = Math.min(+ui.gifWidth.value, video.videoWidth);
    const height = Math.round((width / video.videoWidth) * video.videoHeight / 2) * 2;
    const { start, end } = range(15);
    const count = Math.max(1, Math.floor((end - start) * fps));

    busy = true;
    setProgress(0, 'Preparing…');
    const src = document.createElement('video');
    src.muted = true;
    src.preload = 'auto';
    src.src = item.src;
    try {
      await waitMedia(src, 'loadeddata', 30000);
    } catch { busy = false; src.removeAttribute('src'); src.load(); setProgress(null, 'Could not read the video for GIF export.'); return; }

    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.filter = video.style.filter || 'none';
    if (ui.mirror.checked) { ctx.translate(width, 0); ctx.scale(-1, 1); }

    const w = new ByteWriter();
    gifStart(w, width, height);
    const delay = Math.round(100 / fps);
    try {
      for (let i = 0; i < count; i++) {
        src.currentTime = start + i / fps;
        await waitMedia(src, 'seeked');
        ctx.drawImage(src, 0, 0, width, height);
        const { data } = ctx.getImageData(0, 0, width, height);
        gifFrame(w, width, height, quantize(data, width, height), delay);
        setProgress((i + 1) / count, `Encoding frame ${i + 1} of ${count}…`);
        if (i % 3 === 2) await new Promise((r) => setTimeout(r)); // keep the page responsive
      }
    } catch {
      busy = false; src.removeAttribute('src'); src.load();
      freeLzwTables();
      setProgress(null, 'GIF export is blocked for this video (cross-origin source).');
      return;
    }
    freeLzwTables();
    w.byte(0x3b);
    src.removeAttribute('src'); src.load();
    busy = false;
    const blob = new Blob([w.result()], { type: 'image/gif' });
    download(blob, `${baseName()}_${fmt(start).replace(/:/g, '-')}.gif`);
    setProgress(null, `Saved GIF — ${count} frames, ${width}×${height}, ${(blob.size / 1048576).toFixed(1)} MB.`);
    osd('GIF saved');
  }

  ui.clipBtn.addEventListener('click', saveClip);
  ui.gifBtn.addEventListener('click', saveGif);

  Nova.exporter = { saveClip, saveGif, encodeForTest: { quantize, lzw, gifStart, gifFrame, ByteWriter } };
})();
