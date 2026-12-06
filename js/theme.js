/* Themes: dark / light / match system, plus a custom accent colour. */
(() => {
  'use strict';
  const { ui, store } = Nova;
  const root = document.documentElement;
  const SWATCHES = ['#5b8cff', '#8a5bff', '#e0457b', '#ff7a45', '#f5b700', '#2ec27e', '#14b8c4', '#e8e9ee'];
  const media = matchMedia('(prefers-color-scheme: light)');

  let theme = store.get('theme', 'dark');
  let accent = store.get('accent', '#5b8cff');

  // Second gradient colour: the accent rotated on the colour wheel.
  function shiftHue(hex, deg) {
    const n = parseInt(hex.slice(1), 16);
    let r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    let h = 0, s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h /= 6;
    }
    h = (h + deg / 360 + 1) % 1;
    const f = (p, q, t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    [r, g, b] = s === 0 ? [l, l, l] : [f(p, q, h + 1 / 3), f(p, q, h), f(p, q, h - 1 / 3)];
    return '#' + [r, g, b].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
  }

  function apply() {
    const resolved = theme === 'auto' ? (media.matches ? 'light' : 'dark') : theme;
    root.dataset.theme = resolved;
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-2', shiftHue(accent, 40));
    document.querySelector('meta[name="theme-color"]').content = resolved === 'light' ? '#f4f5f8' : '#0e0f13';
    ui.themeSel.value = theme;
    ui.accentColor.value = accent;
    ui.swatches.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.c === accent));
    store.set('theme', theme);
    store.set('accent', accent);
  }

  ui.swatches.innerHTML = SWATCHES.map((c) => `<button data-c="${c}" style="--c:${c}" title="${c}" aria-label="Accent ${c}"></button>`).join('');
  ui.swatches.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { accent = b.dataset.c; apply(); } });
  ui.themeSel.addEventListener('change', () => { theme = ui.themeSel.value; apply(); });
  ui.accentColor.addEventListener('input', () => { accent = ui.accentColor.value; apply(); });
  media.addEventListener('change', () => { if (theme === 'auto') apply(); });
  apply();
})();
