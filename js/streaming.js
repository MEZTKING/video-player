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

  Nova.sourceHandlers.push(async (item, el) => {
    if (item.type !== 'url') return false;
    const kind = item.stream || detect(item.src);
    if (!kind) return false;
    if (item.stream !== kind) { item.stream = kind; Nova.persist(); Nova.render(); }

    if (kind === 'hls') {
      // Safari plays HLS natively.
      if (el.canPlayType('application/vnd.apple.mpegurl') && !window.MediaSource) { el.src = item.src; return true; }
      await loadScript(LIBS.hls);
      if (!window.Hls?.isSupported()) { el.src = item.src; return true; }
      hls = new window.Hls({ enableWorker: true });
      hls.on(window.Hls.Events.MANIFEST_PARSED, (_, data) => {
        const levels = data.levels.map((l) => ({ height: l.height, bitrate: l.bitrate }));
        fillQualities(levels, (i) => { hls.currentLevel = i; });
      });
      hls.on(window.Hls.Events.ERROR, (_, data) => {
        if (!data.fatal) return;
        if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) { osd('Stream network error — retrying…', 2000); hls.startLoad(); }
        else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
        else { osd('Stream failed to play', 2500); destroy(); }
      });
      hls.loadSource(item.src);
      hls.attachMedia(el);
      return true;
    }

    if (kind === 'dash') {
      await loadScript(LIBS.dash);
      dash = window.dashjs.MediaPlayer().create();
      dash.initialize(el, item.src, false);
      dash.on(window.dashjs.MediaPlayer.events.STREAM_INITIALIZED, () => {
        const levels = dash.getBitrateInfoListFor('video') || [];
        fillQualities(levels.map((l) => ({ height: l.height, bitrate: l.bitrate })), (i) => {
          dash.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: i < 0 } } } });
          if (i >= 0) dash.setQualityFor('video', i);
        });
      });
      dash.on(window.dashjs.MediaPlayer.events.ERROR, () => osd('Stream failed to play', 2500));
      return true;
    }
    return false;
  });

  // Keep the "play when ready" behaviour working for streams that attach asynchronously.
  video.addEventListener('loadedmetadata', () => { if (hls || dash) ui.qualityRow.hidden = ui.quality.options.length < 3; });
})();
