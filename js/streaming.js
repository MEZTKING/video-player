/* Adaptive streaming: HLS (.m3u8) via hls.js and DASH (.mpd) via dash.js, with a quality picker. */
(() => {
  'use strict';
  const { ui, osd, on, video } = Nova;

  const LIBS = {
    hls: 'https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js',
    dash: 'https://cdn.jsdelivr.net/npm/dashjs@4.7.4/dist/dash.all.min.js',
  };
  const loaded = {};
  const loadScript = (src) => loaded[src] ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src;
    s.crossOrigin = 'anonymous'; // a readable (CORS) response, so the offline cache can keep it
    s.onload = res;
    s.onerror = () => { delete loaded[src]; rej(new Error('Failed to load ' + src)); };
    document.head.appendChild(s);
  });

  const detect = (url) => {
    const path = url.split(/[?#]/)[0].toLowerCase();
    if (path.endsWith('.m3u8')) return 'hls';
    if (path.endsWith('.mpd')) return 'dash';
    return null;
  };

  let hls = null, dash = null;

  function destroy() {
    if (hls) { hls.destroy(); hls = null; }
    if (dash) { try { dash.reset(); } catch { /* ignore */ } dash = null; }
    ui.qualityRow.hidden = true;
    ui.quality.innerHTML = '';
  }
  on('beforeload', destroy);

  const label = (h, bitrate) => (h ? h + 'p' : Math.round(bitrate / 1000) + ' kbps');

  function fillQualities(levels, onPick, current) {
    ui.quality.innerHTML = '<option value="-1">Auto</option>' +
      levels.map((l, i) => `<option value="${i}">${label(l.height, l.bitrate)}</option>`).join('');
    ui.quality.value = String(current ?? -1);
    ui.quality.onchange = () => { onPick(+ui.quality.value); osd('Quality: ' + ui.quality.selectedOptions[0].text); };
    ui.qualityRow.hidden = levels.length < 2;
  }

  // isCurrent() turns false as soon as another video is opened (or this one closed) while we wait for a library.
  Nova.sourceHandlers.push(async (item, el, isCurrent = () => true) => {
    if (item.type !== 'url') return false;
    const kind = item.stream || detect(item.src);
    if (!kind) return false;
    if (item.stream !== kind) { item.stream = kind; Nova.persist(); Nova.render(); }

    if (kind === 'hls') {
      // Safari plays HLS natively.
      if (el.canPlayType('application/vnd.apple.mpegurl') && !window.MediaSource) { el.src = item.src; return true; }
      await loadScript(LIBS.hls);
      if (!isCurrent()) return false;
      if (!window.Hls?.isSupported()) { el.src = item.src; return true; }
      const h = hls = new window.Hls({ enableWorker: true });
      h.on(window.Hls.Events.MANIFEST_PARSED, (_, data) => {
        const levels = data.levels.map((l) => ({ height: l.height, bitrate: l.bitrate }));
        fillQualities(levels, (i) => { h.currentLevel = i; });
      });
      h.on(window.Hls.Events.ERROR, (_, data) => {
        if (!data.fatal) return;
        if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) { osd('Stream network error — retrying…', 2000); h.startLoad(); }
        else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) h.recoverMediaError();
        else if (hls === h) { osd('Stream failed to play', 2500); destroy(); }
      });
      h.loadSource(item.src);
      h.attachMedia(el);
      return true;
    }

    if (kind === 'dash') {
      await loadScript(LIBS.dash);
      if (!isCurrent()) return false;
      const d = dash = window.dashjs.MediaPlayer().create();
      d.initialize(el, item.src, false);
      d.on(window.dashjs.MediaPlayer.events.STREAM_INITIALIZED, () => {
        const levels = d.getBitrateInfoListFor('video') || [];
        fillQualities(levels.map((l) => ({ height: l.height, bitrate: l.bitrate })), (i) => {
          d.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: i < 0 } } } });
          if (i >= 0) d.setQualityFor('video', i);
        });
      });
      d.on(window.dashjs.MediaPlayer.events.ERROR, () => osd('Stream failed to play', 2500));
      return true;
    }
    return false;
  });

  // Keep the "play when ready" behaviour working for streams that attach asynchronously.
  video.addEventListener('loadedmetadata', () => { if (hls || dash) ui.qualityRow.hidden = ui.quality.options.length < 3; });
})();
