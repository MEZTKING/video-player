/* Audio: 10-band equalizer with presets, volume boost, balance, night mode (compressor), mono. */
(() => {
  'use strict';
  const { ui, store, osd, video } = Nova;

  const BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const PRESETS = {
    Flat:          [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    'Bass boost':  [7, 6, 5, 3, 1, 0, 0, 0, 0, 0],
    'Treble boost':[0, 0, 0, 0, 0, 1, 3, 5, 6, 7],
    Vocal:         [-3, -2, -1, 1, 3, 4, 4, 3, 1, 0],
    Rock:          [5, 4, 2, -1, -2, -1, 2, 4, 5, 5],
    Pop:           [-1, 1, 3, 4, 3, 0, -1, -1, 1, 2],
    Jazz:          [3, 2, 1, 2, -1, -1, 0, 1, 2, 3],
    Classical:     [4, 3, 2, 1, -1, -1, 0, 2, 3, 4],
    Electronic:    [5, 4, 1, 0, -2, 1, 0, 1, 4, 5],
    'Speech / podcast': [-4, -3, -1, 2, 4, 5, 4, 2, 0, -2],
    'Small speakers':  [6, 5, 4, 2, 0, 0, 1, 2, 3, 2],
  };

  const defaults = { gains: PRESETS.Flat.slice(), preset: 'Flat', boost: 1, balance: 0, night: false, mono: false };
  let state = { ...defaults, ...store.get('audio', {}) };
  if (!Array.isArray(state.gains) || state.gains.length !== BANDS.length) state.gains = PRESETS.Flat.slice();

  /* ---------- Web Audio graph (created on first use) ---------- */
  let ctx, filters, panner, compressor, gain, merger, splitter, monoGain;
  const isDefault = () => state.gains.every((g) => g === 0) && state.boost === 1 && state.balance === 0 && !state.night && !state.mono;

  // Once the video's sound is routed through the effects, a web video from another site whose server doesn't
  // allow it (CORS) plays silent until the page is reloaded. So the effects are never switched on for one.
  const crossOrigin = (item) => {
    if (!item || item.type !== 'url') return false;
    const src = video.currentSrc || item.src || '';
    if (/^(blob|data):/i.test(src)) return false;
    try { return new URL(src, location.href).origin !== location.origin; } catch { return true; }
  };
  let warnedFor = null;

  function build(quiet) {
    if (ctx) return true;
    const item = Nova.current();
    if (crossOrigin(item)) {
      if (!quiet || warnedFor !== item.key) { warnedFor = item.key; osd('Audio effects work with local files, not with links to other websites', 3500); }
      return false;
    }
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = ctx.createMediaElementSource(video);
      filters = BANDS.map((f, i) => {
        const bq = ctx.createBiquadFilter();
        bq.type = i === 0 ? 'lowshelf' : i === BANDS.length - 1 ? 'highshelf' : 'peaking';
        bq.frequency.value = f;
        bq.Q.value = 1.1;
        return bq;
      });
      compressor = ctx.createDynamicsCompressor();
      panner = ctx.createStereoPanner();
      gain = ctx.createGain();
      // Mono: sum L+R into both channels.
      splitter = ctx.createChannelSplitter(2);
      merger = ctx.createChannelMerger(2);
      monoGain = ctx.createGain();
      monoGain.gain.value = 0.5;

      let node = src;
      for (const f of filters) { node.connect(f); node = f; }
      node.connect(compressor);
      compressor.connect(panner);
      panner.connect(gain);
      gain.connect(ctx.destination);
      return true;
    } catch (err) {
      console.warn('[Nova] audio graph failed', err);
      osd('Audio effects are not available here');
      return false;
    }
  }
  let monoOn = false;

  function wireMono(on) {
    if (on === monoOn || !ctx) return;
    monoOn = on;
    compressor.disconnect();
    if (on) {
      compressor.connect(monoGain);
      monoGain.connect(splitter);
      splitter.connect(merger, 0, 0); splitter.connect(merger, 0, 1);
      splitter.connect(merger, 1, 0); splitter.connect(merger, 1, 1);
      merger.connect(panner);
    } else {
      try { monoGain.disconnect(); splitter.disconnect(); merger.disconnect(); } catch { /* ignore */ }
      compressor.connect(panner);
    }
  }

  // Returns false when the effects could not be switched on. quiet: called on our own (playback started),
  // not because the user moved a control.
  function apply(quiet) {
    if (!ctx && isDefault()) return true;
    if (!build(quiet)) return false;
    const item = Nova.current();
    if (crossOrigin(item) && warnedFor !== item.key) {
      // The effects were already switched on for an earlier video, and that cannot be undone without a reload.
      warnedFor = item.key;
      osd('No sound? Reload the page — audio effects can’t be used with this link', 3500);
    }
    ctx.resume();
    filters.forEach((f, i) => { f.gain.value = state.gains[i]; });
    gain.gain.value = state.boost;
    panner.pan.value = state.balance;
    // Night mode: strong compression; otherwise the compressor is effectively bypassed.
    compressor.threshold.value = state.night ? -40 : 0;
    compressor.ratio.value = state.night ? 12 : 1;
    compressor.knee.value = state.night ? 20 : 0;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;
    wireMono(state.mono);
    return true;
  }

  const save = () => store.set('audio', state);

  /* ---------- UI ---------- */
  ui.eqPreset.innerHTML = Object.keys(PRESETS).map((p) => `<option>${p}</option>`).join('') + '<option value="Custom">Custom</option>';
  const fLabel = (f) => (f >= 1000 ? f / 1000 + 'k' : String(f));
  ui.eqBands.innerHTML = BANDS.map((f, i) => `
    <label class="band"><span class="db" id="eqv${i}">0</span>
      <input type="range" min="-12" max="12" step="1" value="0" data-band="${i}" aria-label="${fLabel(f)} Hz" orient="vertical" />
      <span>${fLabel(f)}</span></label>`).join('');

  function syncUI() {
    ui.eqPreset.value = state.preset;
    ui.eqBands.querySelectorAll('input').forEach((el, i) => {
      el.value = state.gains[i];
      document.getElementById('eqv' + i).textContent = (state.gains[i] > 0 ? '+' : '') + state.gains[i];
    });
    ui.boost.value = state.boost; ui.boostOut.textContent = Math.round(state.boost * 100) + '%';
    ui.balance.value = state.balance;
    ui.balanceOut.textContent = state.balance === 0 ? 'C' : (state.balance < 0 ? 'L ' : 'R ') + Math.round(Math.abs(state.balance) * 100);
    ui.nightMode.checked = state.night;
    ui.monoMode.checked = state.mono;
  }

  ui.eqPreset.addEventListener('change', () => {
    if (PRESETS[ui.eqPreset.value]) {
      state.preset = ui.eqPreset.value;
      state.gains = PRESETS[state.preset].slice();
      const done = apply(); syncUI(); save();
      if (done) osd('EQ: ' + state.preset);
    }
  });
  ui.eqBands.addEventListener('input', (e) => {
    const i = e.target.dataset.band;
    if (i === undefined) return;
    state.gains[i] = +e.target.value;
    state.preset = 'Custom';
    apply(); syncUI(); save();
  });
  ui.boost.addEventListener('input', () => { state.boost = +ui.boost.value; apply(); syncUI(); save(); });
  ui.balance.addEventListener('input', () => {
    let v = +ui.balance.value;
    if (Math.abs(v) < 0.06) v = 0; // snap to centre
    state.balance = v; apply(); syncUI(); save();
  });
  ui.nightMode.addEventListener('change', () => { state.night = ui.nightMode.checked; const done = apply(); save(); if (done) osd(state.night ? 'Night mode on' : 'Night mode off'); });
  ui.monoMode.addEventListener('change', () => { state.mono = ui.monoMode.checked; apply(); save(); });
  ui.audioReset.addEventListener('click', () => {
    state = { ...defaults, gains: PRESETS.Flat.slice() };
    apply(); syncUI(); save();
    osd('Audio reset');
  });

  // Browsers only allow audio contexts after a user gesture: apply saved settings on first play.
  video.addEventListener('play', () => apply(true));
  syncUI();
})();
