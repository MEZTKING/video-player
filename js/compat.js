/* Compatibility: plays files the browser can't decode by itself.
   When a file fails, it is inspected with FFmpeg (WebAssembly, runs on this device), then repackaged
   (seconds) or partly/fully converted into a format this browser supports. Embedded text subtitles are
   extracted too. The FFmpeg core (~32 MB) is fetched from a CDN on first use only. */
(() => {
  'use strict';
  const { ui, osd, on, video, fmt, store, download } = Nova;

  const CORE_BASE = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/';
  const SIZES = { js: 111804, wasm: 32232419 };

  /* ================= what this browser can decode ================= */
  const TESTS = {
    h264: ['video/mp4; codecs="avc1.64001F"', 'video/mp4; codecs="avc1.42E01E"'],
    hevc: ['video/mp4; codecs="hvc1.1.6.L93.B0"', 'video/mp4; codecs="hev1.1.6.L93.B0"'],
    vp8: ['video/webm; codecs="vp8"'],
    vp9: ['video/webm; codecs="vp9"', 'video/mp4; codecs="vp09.00.10.08"'],
    av1: ['video/mp4; codecs="av01.0.05M.08"', 'video/webm; codecs="av01.0.05M.08"'],
    theora: ['video/ogg; codecs="theora"'],
    aac: ['audio/mp4; codecs="mp4a.40.2"'],
    mp3: ['audio/mpeg', 'audio/mp4; codecs="mp4a.6B"'],
    opus: ['audio/webm; codecs="opus"', 'audio/mp4; codecs="opus"'],
    vorbis: ['audio/webm; codecs="vorbis"', 'audio/ogg; codecs="vorbis"'],
    flac: ['audio/flac', 'audio/mp4; codecs="flac"'],
    alac: ['audio/mp4; codecs="alac"'],
    ac3: ['audio/mp4; codecs="ac-3"'],
    eac3: ['audio/mp4; codecs="ec-3"'],
  };
  const NAMES = {
    h264: 'H.264 / AVC', hevc: 'H.265 / HEVC', vp8: 'VP8', vp9: 'VP9', av1: 'AV1', theora: 'Theora',
    mpeg4: 'MPEG-4 Part 2 (DivX/Xvid)', msmpeg4v3: 'MS-MPEG4 v3', mpeg2video: 'MPEG-2', mpeg1video: 'MPEG-1',
    wmv1: 'WMV 7', wmv2: 'WMV 8', wmv3: 'WMV 9', vc1: 'VC-1', flv1: 'Sorenson / FLV', h263: 'H.263',
    rv40: 'RealVideo 4', rv30: 'RealVideo 3', prores: 'ProRes', mjpeg: 'Motion JPEG', dvvideo: 'DV',
    aac: 'AAC', mp3: 'MP3', mp2: 'MP2', opus: 'Opus', vorbis: 'Vorbis', flac: 'FLAC', alac: 'ALAC',
    ac3: 'Dolby Digital (AC-3)', eac3: 'Dolby Digital Plus (E-AC-3)', truehd: 'Dolby TrueHD', dts: 'DTS',
    wmav2: 'WMA', wmapro: 'WMA Pro', amr_nb: 'AMR', cook: 'RealAudio', pcm_s16le: 'PCM', pcm_s24le: 'PCM 24-bit',
    subrip: 'SubRip (SRT)', ass: 'ASS', ssa: 'SSA', webvtt: 'WebVTT', mov_text: 'MP4 text',
    hdmv_pgs_subtitle: 'PGS (Blu-ray, image)', dvd_subtitle: 'VobSub (DVD, image)', dvb_subtitle: 'DVB (image)',
  };
  const LANGS = {
    eng: 'English', jpn: 'Japanese', spa: 'Spanish', fre: 'French', fra: 'French', ger: 'German', deu: 'German',
    ita: 'Italian', por: 'Portuguese', rus: 'Russian', chi: 'Chinese', zho: 'Chinese', kor: 'Korean', ara: 'Arabic',
    hin: 'Hindi', ben: 'Bengali', tur: 'Turkish', pol: 'Polish', dut: 'Dutch', nld: 'Dutch', swe: 'Swedish',
    ind: 'Indonesian', vie: 'Vietnamese', tha: 'Thai', ukr: 'Ukrainian', heb: 'Hebrew', gre: 'Greek', ell: 'Greek',
    urd: 'Urdu', tam: 'Tamil', tel: 'Telugu', msa: 'Malay', may: 'Malay', fil: 'Filipino', per: 'Persian', fas: 'Persian',
  };
  const TEXT_SUBS = ['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text', 'microdvd', 'sami', 'subviewer', 'subviewer1', 'mpl2', 'realtext', 'jacosub', 'pjs', 'vplayer', 'stl'];

  const MSE = window.MediaSource || window.ManagedMediaSource;
  const tester = document.createElement('video');
  const can = (codec) => (TESTS[codec] || []).some((t) => {
    try { return tester.canPlayType(t) !== '' || !!MSE?.isTypeSupported?.(t); } catch { return false; }
  });
  const isHighBitDepth = (s) => /10le|10be|12le|12be/.test(s.pix_fmt || '');
  const videoOK = (s) => {
    if (!can(s.codec_name)) return false;
    // 10-bit / 4:2:2 / 4:4:4 H.264 decodes almost nowhere in browsers.
    if (s.codec_name === 'h264' && (isHighBitDepth(s) || /422|444/.test(s.pix_fmt || '') || /High 10|High 4:/.test(s.profile || ''))) return false;
    if (s.codec_name === 'hevc' && isHighBitDepth(s)) return tester.canPlayType('video/mp4; codecs="hvc1.2.4.L120.90"') !== '';
    return true;
  };
  const audioOK = (s) => can(s.codec_name);
  const label = (c) => NAMES[c] || (c || '?').toUpperCase();
  const lang = (s) => { const l = s.tags?.language; return l && l !== 'und' ? (LANGS[l] || l.toUpperCase()) : ''; };

  // Filled in the first time the Formats tab is opened: it asks the browser about ~30 formats.
  let codecTableDone = false;
  function renderCodecTable() {
    if (codecTableDone) return;
    codecTableDone = true;
    const rows = [
      ['Video', ['h264', 'hevc', 'vp9', 'av1', 'vp8', 'theora']],
      ['Audio', ['aac', 'mp3', 'opus', 'flac', 'vorbis', 'ac3', 'eac3', 'alac']],
    ];
    const hls = tester.canPlayType('application/vnd.apple.mpegurl') !== '' || !!MSE;
    ui.codecTable.innerHTML = rows.map(([title, list]) => `<div class="ct-title">${title}</div>` +
      list.map((c) => `<span class="${can(c) ? 'yes' : 'no'}">${can(c) ? '✓' : '✗'} ${label(c)}</span>`).join('')).join('') +
      `<div class="ct-title">Streaming</div><span class="${hls ? 'yes' : 'no'}">${hls ? '✓' : '✗'} HLS &amp; DASH</span>` +
      `<p class="muted small">Anything marked ✗, and formats like AVI, WMV, FLV, DTS or TrueHD, is converted automatically when you play it.</p>`;
  }
  on('tab', (name) => { if (name === 'formats') renderCodecTable(); });

  /* ================= FFmpeg engine ================= */
  let engineP = null;
  let ff = null;
  const logs = [];

  async function fetchBlobURL(url, type, known, onBytes) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Download failed (' + res.status + ')');
    const total = Math.max(+res.headers.get('content-length') || 0, known);
    if (!res.body) return URL.createObjectURL(new Blob([await res.arrayBuffer()], { type }));
    const reader = res.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      onBytes?.(got, total);
    }
    return URL.createObjectURL(new Blob(chunks, { type }));
  }

  function engine() {
    return engineP ||= (async () => {
      if (location.protocol === 'file:') {
        throw new Error('The converter needs NovaPlayer to be opened from a web address (for example GitHub Pages or a local web server), not as a file on disk.');
      }
      if (typeof WebAssembly !== 'object' || typeof Worker !== 'function') throw new Error('This browser cannot run the converter (no WebAssembly).');
      setStatus('Loading the converter…', 0);
      const { FFmpeg } = await import(new URL('vendor/ffmpeg/index.js', document.baseURI).href);
      const coreURL = await fetchBlobURL(CORE_BASE + 'ffmpeg-core.js', 'text/javascript', SIZES.js);
      const wasmURL = await fetchBlobURL(CORE_BASE + 'ffmpeg-core.wasm', 'application/wasm', SIZES.wasm, (got, total) =>
        setStatus(`Downloading the converter (one time only): ${(got / 1048576).toFixed(0)} / ${(total / 1048576).toFixed(0)} MB`, got / total));
      setStatus('Starting the converter…', 1);
      const inst = new FFmpeg();
      inst.on('log', ({ message }) => { logs.push(message); if (logs.length > 300) logs.shift(); });
      try { await inst.load({ coreURL, wasmURL }); }
      finally {
        // The converter now runs from its own compiled copy: release the 32 MB download held behind these addresses.
        URL.revokeObjectURL(coreURL);
        URL.revokeObjectURL(wasmURL);
      }
      ff = inst;
      return inst;
    })().catch((err) => {
      engineP = null;
      if (err instanceof TypeError || /fetch|import|network/i.test(err.message)) {
        throw new Error(navigator.onLine === false
          ? 'You are offline. Connect once so the converter can download (it works offline after that).'
          : 'Could not download the converter. Check your connection, or whether a firewall blocks cdn.jsdelivr.net.');
      }
      throw err;
    });
  }

  /* ================= input, probe, plan ================= */
  let mounted = null; // { key, path }
  const infoCache = new Map();

  async function mountInput(item) {
    const key = item.key;
    if (mounted?.key === key) return mounted.path;
    const srcURL = item.originalSrc || item.src;
    let blob;
    if (srcURL.startsWith('blob:')) blob = await (await fetch(srcURL)).blob();
    else {
      setStatus('Downloading the video for conversion…', null);
      let res;
      try { res = await fetch(srcURL, { mode: 'cors' }); } catch {
        throw new Error('This website does not allow its video to be converted (CORS). Download the file and open it instead.');
      }
      if (!res.ok) throw new Error('Could not download the video (' + res.status + ').');
      blob = await res.blob();
    }
    const ext = ((item.name.match(/\.([a-z0-9]{1,5})$/i) || [])[1] || 'bin').toLowerCase();
    const name = 'input.' + ext;
    if (mounted) { try { await ff.unmount('/in'); } catch { /* not mounted */ } }
    try { await ff.createDir('/in'); } catch { /* exists */ }
    await ff.mount('WORKERFS', { blobs: [{ name, data: blob }] }, '/in');
    mounted = { key, path: '/in/' + name, size: blob.size };
    return mounted.path;
  }

  async function probe(item) {
    if (infoCache.has(item.key)) return infoCache.get(item.key);
    await engine();
    setStatus('Looking inside the file…', null);
    const path = await mountInput(item);
    await ff.ffprobe(['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path, '-o', '/probe.json']);
    let json;
    try { json = JSON.parse(await ff.readFile('/probe.json', 'utf8')); } catch { throw new Error('This does not look like a video or audio file NovaPlayer can read.'); }
    finally { ff.deleteFile('/probe.json').catch(() => {}); }
    const streams = json.streams || [];
    const info = {
      container: json.format?.format_long_name || json.format?.format_name || 'Unknown',
      duration: +json.format?.duration || 0,
      size: +json.format?.size || mounted.size,
      video: streams.filter((s) => s.codec_type === 'video' && !s.disposition?.attached_pic),
      audio: streams.filter((s) => s.codec_type === 'audio'),
      subs: streams.filter((s) => s.codec_type === 'subtitle'),
    };
    if (!info.video.length && !info.audio.length) throw new Error('No playable video or audio was found in this file.');
    infoCache.set(item.key, info);
    return info;
  }

  function plan(info, opts) {
    const v = info.video[0] || null;
    const a = info.audio[Math.min(opts.audio || 0, info.audio.length - 1)] || null;
    let vCopy = v ? videoOK(v) : null;
    let aCopy = a ? audioOK(a) : null;
    const webmVideo = v && vCopy && ['vp8', 'vp9', 'av1'].includes(v.codec_name);
    let out = (webmVideo && (!a || ['opus', 'vorbis'].includes(a.codec_name) || !aCopy)) ? 'webm' : 'mp4';
    if (!v && a && aCopy && ['opus', 'vorbis'].includes(a.codec_name)) out = 'webm';
    if (out === 'mp4') {
      if (v && ['vp8', 'theora'].includes(v.codec_name)) vCopy = false;
      if (a && a.codec_name === 'vorbis') aCopy = false;
    } else if (a && !['opus', 'vorbis'].includes(a.codec_name)) aCopy = false;

    const args = [];
    if (opts.start > 0) args.push('-ss', opts.start.toFixed(3));
    args.push('-i', mounted.path);
    if (opts.duration) args.push('-t', String(opts.duration));
    if (v) args.push('-map', '0:' + v.index);
    if (a) args.push('-map', '0:' + a.index);
    if (v) {
      if (vCopy) {
        args.push('-c:v', 'copy');
        if (v.codec_name === 'hevc' && out === 'mp4') args.push('-tag:v', 'hvc1'); // required by Safari
      } else {
        args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p');
        const scale = opts.quality === 'fast' && v.height > 720;
        args.push('-vf', scale ? 'scale=-2:720' : 'scale=trunc(iw/2)*2:trunc(ih/2)*2');
      }
    }
    if (a) {
      if (aCopy) args.push('-c:a', 'copy');
      else if (out === 'webm') args.push('-c:a', 'libopus', '-b:a', '128k', '-ac', '2');
      else args.push('-c:a', 'aac', '-b:a', '160k', '-ac', '2');
    }
    args.push('-avoid_negative_ts', 'make_zero');
    if (out === 'mp4') args.push('-movflags', '+faststart');
    args.push('/out.' + out);
    const kind = !v ? (aCopy ? 'repackage' : 'audio') : !vCopy ? 'video' : aCopy || !a ? 'repackage' : 'audio';
    return { args, out, v, a, vCopy, aCopy, kind };
  }

  const PLAN_TEXT = {
    repackage: 'Repackage only — fast, no quality loss.',
    audio: 'Convert the sound only — fast, picture untouched.',
    video: 'Convert the picture — slow (roughly real time or slower), so try 10 or 30 minutes first.',
  };

  /* ================= jobs ================= */
  let busy = false;
  let cancelled = false;

  function setStatus(text, p) {
    ui.convStatus.textContent = text || '';
    ui.compatText2.textContent = text || '';
    const show = p !== undefined && p !== false;
    for (const bar of [ui.convProgress, ui.compatBar]) {
      bar.hidden = !show;
      bar.classList.toggle('indeterminate', p === null);
      if (typeof p === 'number') bar.firstElementChild.style.width = Math.round(p * 100) + '%';
    }
  }
  function setBusy(b) {
    busy = b;
    ui.convCancel.hidden = !b;
    ui.compatCancel.hidden = !b;
    ui.compatGo.disabled = b;
    ui.convertBtn.disabled = b;
    ui.scanBtn.disabled = b;
    ui.extractSubsBtn.disabled = b;
  }
  function fail(err) {
    if (cancelled) { setStatus('Cancelled.'); return; }
    console.error('[Nova] conversion failed', err, logs.slice(-15).join('\n'));
    setStatus('⚠ ' + (err?.message || 'Conversion failed.'));
    showBanner('⚠ ' + (err?.message || 'Conversion failed.'), false);
  }

  function cancel() {
    if (!busy) return;
    cancelled = true;
    try { ff?.terminate(); } catch { /* ignore */ }
    ff = null; engineP = null; mounted = null;
    setBusy(false);
    setStatus('Cancelled.');
    hideBanner();
  }

  const subName = (s, i) => {
    const title = s.tags?.title || lang(s) || 'Embedded ' + (i + 1);
    const code = (s.tags?.language || 'und').toLowerCase();
    return `${title}.${code}.vtt`;
  };

  async function extractSubs(info, opts = {}) {
    const text = info.subs.filter((s) => TEXT_SUBS.includes(s.codec_name));
    if (!text.length) return [];
    const args = [];
    if (opts.start > 0) args.push('-ss', opts.start.toFixed(3));
    args.push('-i', mounted.path);
    if (opts.duration) args.push('-t', String(opts.duration));
    text.forEach((s, i) => args.push('-map', '0:' + s.index, '-c:s', 'webvtt', `/sub${i}.vtt`));
    await ff.exec(args);
    const files = [];
    for (let i = 0; i < text.length; i++) {
      try {
        const vtt = await ff.readFile(`/sub${i}.vtt`, 'utf8');
        if (/-->/.test(vtt)) files.push(new File([vtt], subName(text[i], i), { type: 'text/vtt' }));
        await ff.deleteFile(`/sub${i}.vtt`);
      } catch { /* that track produced nothing */ }
    }
    return files;
  }

  async function scan() {
    const item = Nova.current();
    if (!item) { osd('Open a video first'); return null; }
    if (item.stream) { setStatus('Streams are handled by the stream player and need no conversion.'); return null; }
    if (busy) return null;
    cancelled = false;
    setBusy(true);
    try {
      const info = await probe(item);
      renderInfo(item, info);
      setStatus('');
      return info;
    } catch (err) { fail(err); return null; } finally { setBusy(false); }
  }

  async function convertAndPlay(reason) {
    const item = Nova.current();
    if (!item || busy) return;
    if (item.stream) { setStatus('Streams need no conversion.'); return; }
    const idx = Nova.index;
    cancelled = false;
    setBusy(true);
    showBanner(reason || 'Converting…', true);
    const resumeAt = video.currentTime || 0;
    try {
      const info = await probe(item);
      renderInfo(item, info);
      const range = ui.convRange.value;
      const opts = {
        audio: +ui.audioPick.value || 0,
        quality: ui.convQuality.value,
        start: range === 'all' ? 0 : resumeAt,
        duration: range === 'all' ? 0 : +range,
      };
      const p = plan(info, opts);
      const total = opts.duration ? Math.min(opts.duration, info.duration - opts.start) : info.duration - opts.start;
      const started = performance.now();
      const onProgress = ({ time }) => {
        const done = Math.max(0, time / 1e6);
        const frac = total > 0 ? Math.min(1, done / total) : null;
        const secs = (performance.now() - started) / 1000;
        const eta = frac && frac > 0.02 ? Math.round(secs / frac - secs) : null;
        setStatus(`${PLAN_TEXT[p.kind].split(' —')[0]}: ${fmt(done)} of ${fmt(total)}` + (eta !== null ? ` · about ${fmt(eta)} left` : ''), frac ?? null);
      };
      ff.on('progress', onProgress);
      setStatus(PLAN_TEXT[p.kind], 0);
      let ret;
      try { ret = await ff.exec(p.args); } finally { ff?.off('progress', onProgress); }
      if (cancelled) return;
      if (ret !== 0) throw new Error('The converter could not process this file. ' + (logs.slice(-3).join(' ').slice(0, 200)));
      const data = await ff.readFile('/out.' + p.out);
      await ff.deleteFile('/out.' + p.out);
      setStatus('Extracting subtitles…', null);
      const subs = await extractSubs(info, opts).catch(() => []);

      const type = (p.v ? 'video/' : 'audio/') + p.out;
      const blob = new Blob([data], { type });
      if (item.convertedSrc) URL.revokeObjectURL(item.convertedSrc);
      item.originalSrc ||= item.src;
      item.convertedSrc = URL.createObjectURL(blob);
      item.convertedBlob = blob;
      item.convertedExt = p.out === 'webm' ? 'webm' : p.v ? 'mp4' : 'm4a';
      item.src = item.convertedSrc;
      item.partial = !!opts.duration || opts.start > 0;
      if (Nova.playlist[idx] !== item) return; // playlist changed meanwhile
      dismissedFor = item.key;
      await Nova.load(idx, true);
      subs.forEach((f) => Nova.emit('subtitlefile', f));
      const secs = ((performance.now() - started) / 1000).toFixed(1);
      setStatus(`✓ Done in ${secs}s.` + (subs.length ? ` ${subs.length} subtitle track${subs.length > 1 ? 's' : ''} added.` : '') +
        (item.partial ? ` Playing ${fmt(opts.start)}–${fmt(opts.start + total)}.` : ''));
      hideBanner();
      osd(item.partial ? 'Converted part — playing' : 'Converted — playing', 2000);
      renderInfo(item, info);
    } catch (err) { fail(err); } finally { setBusy(false); }
  }

  async function extractOnly() {
    const item = Nova.current();
    if (!item || busy) return;
    cancelled = false;
    setBusy(true);
    try {
      const info = await probe(item);
      renderInfo(item, info);
      if (!info.subs.length) { setStatus('This file has no embedded subtitles.'); return; }
      setStatus('Extracting subtitles…', null);
      const files = await extractSubs(info);
      files.forEach((f) => Nova.emit('subtitlefile', f));
      const images = info.subs.length - files.length;
      setStatus(files.length ? `✓ ${files.length} subtitle track${files.length > 1 ? 's' : ''} added — see the Subtitles tab.` : '') ;
      if (images > 0) ui.convStatus.textContent += ` ${images} image-based track${images > 1 ? 's' : ''} (PGS/DVD) can't be turned into text.`;
    } catch (err) { fail(err); } finally { setBusy(false); }
  }

  /* ================= file details panel ================= */
  function renderInfo(item, info) {
    const rows = [];
    const sz = info.size ? ` · ${(info.size / 1048576).toFixed(info.size > 1e9 ? 0 : 1)} MB` : '';
    rows.push(`<div class="fi-head">${Nova.escapeHtml(info.container)} · ${fmt(info.duration)}${sz}</div>`);
    for (const s of info.video) {
      const ok = videoOK(s);
      const bits = isHighBitDepth(s) ? ' 10-bit' : '';
      rows.push(`<div class="${ok ? 'yes' : 'no'}">${ok ? '✓' : '✗'} Picture: ${label(s.codec_name)}${bits} ${s.width}×${s.height}${ok ? '' : ' → will convert to H.264'}</div>`);
    }
    info.audio.forEach((s) => {
      const ok = audioOK(s);
      const ch = s.channels ? (s.channels === 6 ? ' 5.1' : s.channels === 8 ? ' 7.1' : s.channels === 1 ? ' mono' : ' stereo') : '';
      const l = lang(s) || s.tags?.title || '';
      rows.push(`<div class="${ok ? 'yes' : 'no'}">${ok ? '✓' : '✗'} Sound: ${label(s.codec_name)}${ch}${l ? ' · ' + Nova.escapeHtml(l) : ''}${ok ? '' : ' → will convert to AAC'}</div>`);
    });
    info.subs.forEach((s) => {
      const text = TEXT_SUBS.includes(s.codec_name);
      const l = lang(s) || s.tags?.title || '';
      rows.push(`<div class="${text ? 'yes' : 'meh'}">${text ? '💬' : '🖼'} Subtitles: ${label(s.codec_name)}${l ? ' · ' + Nova.escapeHtml(l) : ''}${text ? '' : ' (image, not extractable)'}</div>`);
    });
    const p = plan(info, { audio: +ui.audioPick.value || 0, quality: ui.convQuality.value });
    rows.push(`<div class="fi-plan">${item.convertedSrc ? 'Playing the converted copy. ' : ''}Plan: ${PLAN_TEXT[p.kind]}</div>`);
    ui.fileInfo.innerHTML = rows.join('');

    if (info.audio.length > 1) {
      const prev = ui.audioPick.value;
      ui.audioPick.innerHTML = info.audio.map((s, i) =>
        `<option value="${i}">${i + 1}. ${Nova.escapeHtml(lang(s) || 'Track')} — ${label(s.codec_name)}${s.tags?.title ? ' · ' + Nova.escapeHtml(s.tags.title) : ''}</option>`).join('');
      ui.audioPick.value = prev && +prev < info.audio.length ? prev : '0';
      ui.audioPickRow.hidden = false;
    } else ui.audioPickRow.hidden = true;
    ui.originalBtn.hidden = !item.convertedSrc;
    ui.saveConvBtn.hidden = !item.convertedBlob;
  }

  /* ================= banner on the player ================= */
  let dismissedFor = null;
  function showBanner(text, working) {
    ui.compatText.textContent = text;
    ui.compatGo.hidden = !!working;
    ui.compatBanner.hidden = false;
  }
  function hideBanner() { ui.compatBanner.hidden = true; }

  function offer(item, text) {
    if (!item || item.stream || busy || dismissedFor === item.key) return;
    if (store.get('autoConvert', !navigator.connection?.saveData)) { convertAndPlay(text + ' Converting it on your device…'); return; }
    showBanner(text, false);
  }

  ui.compatGo.addEventListener('click', () => convertAndPlay('Converting on your device…'));
  ui.compatMore.addEventListener('click', () => { Nova.showTab('formats'); scan(); });
  ui.compatClose.addEventListener('click', () => { dismissedFor = Nova.current()?.key || null; hideBanner(); });
  ui.compatCancel.addEventListener('click', cancel);

  /* ================= automatic detection ================= */
  const AUDIO_EXT = /\.(mp3|m4a|m4b|aac|ac3|eac3|dts|wav|wv|ogg|oga|opus|flac|alac|aif|aiff|ape|wma|amr|mka|caf)$/i;
  let soundChecked = false, pictureTimer = null;

  on('playerror', (item) => {
    if (!item) return;
    if (item.convertedSrc && item.src === item.convertedSrc) { showBanner('⚠ Even the converted copy failed to play in this browser.', false); return; }
    offer(item, `Your browser can't play “${item.name}”.`);
  });

  on('beforeload', () => { hideBanner(); soundChecked = false; clearTimeout(pictureTimer); });
  on('itemchange', (item) => {
    if (!busy) setStatus('');
    backgroundScan(item);
    ui.fileInfo.innerHTML = item ? '<span class="muted">Scan the file to see what is inside it.</span>' : '<span class="muted">Open a video first.</span>';
    ui.audioPickRow.hidden = true;
    ui.originalBtn.hidden = !item?.convertedSrc;
    ui.saveConvBtn.hidden = !item?.convertedBlob;
    if (item && infoCache.has(item.key)) renderInfo(item, infoCache.get(item.key));
  });
  on('itemremoved', (item) => {
    if (item.convertedSrc) URL.revokeObjectURL(item.convertedSrc);
    // While the converted copy was playing, the opened file itself was kept under originalSrc: release it too.
    if (item.type === 'file' && item.originalSrc && item.originalSrc !== item.src) URL.revokeObjectURL(item.originalSrc);
    infoCache.delete(item.key);
    if (mounted?.key === item.key) mounted.key = null; // still mounted: remount on next use
  });

  // Picture missing: the container opened but the video codec isn't supported (sound may still play).
  video.addEventListener('loadedmetadata', () => {
    const item = Nova.current();
    clearTimeout(pictureTimer);
    if (!item || item.stream || AUDIO_EXT.test(item.name)) return;
    pictureTimer = setTimeout(() => {
      if (Nova.current() === item && !video.videoWidth && video.readyState >= 1) {
        offer(item, 'The picture in this file uses a format your browser can\'t show.');
      }
    }, 1500);
  });

  // Sound missing: Chromium and Firefox expose whether audio is being decoded.
  video.addEventListener('timeupdate', () => {
    const item = Nova.current();
    if (soundChecked || !item || item.stream || video.muted || video.volume === 0 || video.currentTime < 3 || video.paused) return;
    soundChecked = true;
    const noAudioChromium = 'webkitAudioDecodedByteCount' in video && video.webkitAudioDecodedByteCount === 0 && video.webkitVideoDecodedByteCount > 0;
    const noAudioFirefox = 'mozHasAudio' in video && video.mozHasAudio === false;
    if (!(noAudioChromium || noAudioFirefox) || item.convertedSrc) return;
    // A silent video is also possible, so only offer — never convert on our own.
    if (busy || dismissedFor === item.key) return;
    showBanner('No sound? If this video should have sound, its audio format isn\'t supported by your browser.', false);
    ui.compatGo.textContent = 'Fix sound';
  });

  /* ================= embedded subtitles & extra audio tracks ================= */
  // Browsers ignore subtitles inside MKV/MP4 files and only play the first audio track.
  // Once the converter has been downloaded (it is cached), files that do play are scanned quietly
  // and their text subtitles are added automatically.
  const CONTAINER_EXT = /\.(mkv|mk3d|mp4|m4v|mov|webm)$/i;
  async function engineCached() {
    if (ff) return true;
    try { return !!(await caches.match(CORE_BASE + 'ffmpeg-core.wasm')); } catch { return false; }
  }
  async function backgroundScan(item) {
    if (!item || item.stream || item.convertedSrc || item.type !== 'file' || !CONTAINER_EXT.test(item.name)) return;
    if (!(await engineCached())) return;
    await new Promise((r) => setTimeout(r, 1500)); // let playback start first
    if (busy || Nova.current() !== item || item.convertedSrc) return;
    setBusy(true);
    try {
      const info = await probe(item);
      if (Nova.current() !== item) return;
      renderInfo(item, info);
      setStatus('');
      const hasOwnSubs = [...video.textTracks].some((t) => t.kind === 'subtitles' || t.kind === 'captions');
      if (info.subs.some((s) => TEXT_SUBS.includes(s.codec_name)) && !hasOwnSubs) {
        const files = await extractSubs(info);
        if (Nova.current() !== item) return;
        files.forEach((f) => Nova.emit('subtitlefile', f));
        if (files.length) osd(`${files.length} subtitle track${files.length > 1 ? 's' : ''} found in this file`, 2200);
      }
      if (info.audio.length > 1) osd(`${info.audio.length} audio tracks — pick one in the Formats tab`, 2500);
    } catch (err) { console.warn('[Nova] background scan skipped', err); setStatus(''); }
    finally { setBusy(false); }
  }

  /* ================= Formats tab controls ================= */
  ui.autoConvert.checked = store.get('autoConvert', !navigator.connection?.saveData);
  ui.autoConvert.addEventListener('change', () => store.set('autoConvert', ui.autoConvert.checked));
  ui.scanBtn.addEventListener('click', scan);
  ui.convertBtn.addEventListener('click', () => convertAndPlay('Converting on your device…'));
  ui.extractSubsBtn.addEventListener('click', extractOnly);
  ui.convCancel.addEventListener('click', cancel);
  ui.convQuality.addEventListener('change', () => { const it = Nova.current(); if (it && infoCache.has(it.key)) renderInfo(it, infoCache.get(it.key)); });
  ui.audioPick.addEventListener('change', () => {
    const it = Nova.current();
    if (it && infoCache.has(it.key)) renderInfo(it, infoCache.get(it.key));
    setStatus('Press “Convert & play” to switch to this audio track.');
  });
  ui.originalBtn.addEventListener('click', () => {
    const it = Nova.current();
    if (!it?.originalSrc) return;
    dismissedFor = it.key;
    it.src = it.originalSrc;
    it.partial = false;
    Nova.load(Nova.index, true);
  });
  ui.saveConvBtn.addEventListener('click', () => {
    const it = Nova.current();
    if (!it?.convertedBlob) return;
    download(it.convertedBlob, it.name.replace(/\.[^.]+$/, '') + ' (converted).' + it.convertedExt);
  });
  video.addEventListener('loadstart', () => { ui.compatGo.textContent = 'Convert & play'; });

  Nova.compat = { can, probe, scan, convertAndPlay, extractOnly, cancel, plan, get busy() { return busy; } };
})();
