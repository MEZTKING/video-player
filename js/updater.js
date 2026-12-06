/* In-app updater: checks for a newer NovaPlayer, updates in one click (keeping your place), and shows what's new.
   - Same site: compares the running version with the site's version.json; "Update now" refreshes the app.
   - Other copies (a local server, another host, a downloaded file): compares with the official site and links to it. */
(() => {
  'use strict';
  const { ui, store, osd, on, video, fmt } = Nova;

  const CURRENT = window.NOVA_VERSION || '0.0.0';
  const OFFICIAL = 'https://meztking.github.io/video-player/';
  const REPO = 'https://github.com/MEZTKING/video-player';
  const CHECK_EVERY = 6 * 3600e3;    // while the app stays open
  const RECHECK_AFTER = 3600e3;      // when you come back to the tab

  const onWeb = /^https?:$/.test(location.protocol);
  const isOfficial = location.href.startsWith(OFFICIAL);

  const cmp = (a, b) => {
    const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
    return 0;
  };
  const ago = (t) => {
    if (!t) return 'never';
    const s = Math.round((Date.now() - t) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return new Date(t).toLocaleDateString();
  };

  ui.appVersion.textContent = CURRENT;
  ui.autoUpdate.checked = store.get('autoUpdate', true);
  ui.autoUpdate.addEventListener('change', () => store.set('autoUpdate', ui.autoUpdate.checked));

  let offer = null;     // { kind: 'reload' | 'download', info }
  let checking = null;
  const status = (t) => { ui.updStatus.textContent = t; };

  async function fetchFeed(url) {
    const r = await fetch(url, { cache: 'no-store', mode: 'cors' });
    if (!r.ok) throw new Error(String(r.status));
    const data = await r.json();
    if (!data || typeof data.version !== 'string') throw new Error('bad feed');
    return data;
  }

  function check(manual) {
    return checking ||= (async () => {
      status('Checking for updates…');
      ui.updCheckBtn.disabled = true;
      let local = null, upstream = null;
      // 1) This site's own version: a newer one here means "reload to update".
      if (onWeb) { try { local = await fetchFeed(new URL('version.json', document.baseURI).href); } catch { /* not published here */ } }
      // 2) The official site: for copies running elsewhere.
      // After a failure (offline, or the site isn't public yet) only retry once a day, unless asked.
      if (!isOfficial && (manual || Date.now() - store.get('upstreamFailAt', 0) > 24 * 3600e3)) {
        try { upstream = await fetchFeed(OFFICIAL + 'version.json'); store.del('upstreamFailAt'); }
        catch { store.set('upstreamFailAt', Date.now()); }
      }
      store.set('lastUpdateCheck', Date.now());
      if (local) store.set('feed', local);

      if (local && cmp(local.version, CURRENT) > 0) show({ kind: 'reload', info: local }, manual);
      else if (upstream && cmp(upstream.version, CURRENT) > 0 && cmp(upstream.version, local?.version || '0') > 0) show({ kind: 'download', info: upstream }, manual);
      else if (!local && !upstream) status(navigator.onLine === false ? 'Offline — will check again when you are back online.' : 'Could not reach the update server.');
      else { status(`You're up to date · checked ${ago(Date.now())}`); if (manual) osd('NovaPlayer is up to date'); }
    })().finally(() => { checking = null; ui.updCheckBtn.disabled = false; });
  }

  /* ---------- update bar ---------- */
  function show(o, manual) {
    offer = o;
    const v = o.info.version;
    status(o.kind === 'reload' ? `Version ${v} is ready to install.` : `Version ${v} is available on the NovaPlayer website.`);
    if (!manual && store.get('snoozed') === v && Date.now() < store.get('snoozedUntil', 0)) return;
    ui.updTitle.textContent = `NovaPlayer ${v} is available`;
    const first = o.info.history?.find((h) => h.version === v)?.notes?.[0] || o.info.notes?.[0] || '';
    ui.updText.textContent = first;
    ui.updApply.textContent = o.kind === 'reload' ? 'Update now' : 'Get it';
    ui.updateBar.hidden = false;
  }
  ui.updLater.addEventListener('click', () => {
    if (offer) { store.set('snoozed', offer.info.version); store.set('snoozedUntil', Date.now() + 24 * 3600e3); }
    ui.updateBar.hidden = true;
    osd('We\'ll remind you tomorrow — or update from Tools anytime', 2200);
  });
  ui.updNotes.addEventListener('click', () => offer && whatsNew(offer.info, CURRENT, true));

  let confirmUntil = 0;
  ui.updApply.addEventListener('click', () => {
    if (!offer) return;
    if (offer.kind === 'download') { window.open(isOfficial ? REPO : OFFICIAL, '_blank', 'noopener'); return; }
    if (Nova.compat?.busy) { osd('Please wait for the conversion to finish first', 2500); return; }
    if (Nova.together?.room && Date.now() > confirmUntil) {
      confirmUntil = Date.now() + 4000;
      osd('Updating will leave the watch-together room — click Update now again to continue', 3500);
      return;
    }
    apply();
  });

  async function apply() {
    ui.updApply.disabled = true;
    ui.updApply.textContent = 'Updating…';
    // Remember exactly where you were; the app picks it up after reloading.
    const cur = Nova.current();
    if (cur) {
      store.set('pos:' + cur.key, video.currentTime);
      store.set('resumeAfterUpdate', { key: cur.key, time: video.currentTime, playing: !video.paused, from: CURRENT });
    }
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg) {
        await reg.update();
        const sw = reg.installing || reg.waiting;
        if (sw) {
          sw.postMessage({ type: 'SKIP_WAITING' });
          await new Promise((res) => {
            const done = () => { if (sw.state === 'activated' || sw.state === 'redundant') res(); };
            sw.addEventListener('statechange', done);
            done();
            setTimeout(res, 8000);
          });
        }
      }
    } catch { /* no service worker: a plain reload still fetches the new files */ }
    location.reload();
  }

  /* ---------- what's new ---------- */
  function whatsNew(feed, since, upcoming) {
    const list = (feed?.history || []).filter((h) => cmp(h.version, since) > 0).slice(0, 6);
    ui.whatsNewTitle.textContent = upcoming ? `What's new in ${feed.version}` : `Updated to NovaPlayer ${CURRENT}`;
    ui.whatsNewBody.innerHTML = '';
    if (!list.length) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'Release notes are not available right now.';
      ui.whatsNewBody.appendChild(p);
    }
    for (const h of list) {
      const sec = document.createElement('section');
      const head = document.createElement('h3');
      head.textContent = `${h.version}` + (h.date ? ` · ${new Date(h.date + 'T00:00').toLocaleDateString()}` : '');
      const ul = document.createElement('ul');
      for (const n of h.notes || []) { const li = document.createElement('li'); li.textContent = n; ul.appendChild(li); }
      sec.append(head, ul);
      ui.whatsNewBody.appendChild(sec);
    }
    ui.whatsNewModal.classList.add('open');
  }
  const closeWhatsNew = () => ui.whatsNewModal.classList.remove('open');
  ui.closeWhatsNew.addEventListener('click', closeWhatsNew);
  ui.whatsNewModal.addEventListener('click', (e) => { if (e.target === ui.whatsNewModal) closeWhatsNew(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeWhatsNew(); });
  ui.whatsNewBtn.addEventListener('click', async () => {
    let feed = store.get('feed', null);
    if (onWeb) { try { feed = await fetchFeed(new URL('version.json', document.baseURI).href); } catch { /* use saved copy */ } }
    whatsNew(feed, '0', false);
    ui.whatsNewTitle.textContent = 'Release notes';
  });
  ui.updCheckBtn.addEventListener('click', () => check(true));

  /* ---------- after an update ---------- */
  on('ready', async () => {
    const last = store.get('lastVersion', null);
    store.set('lastVersion', CURRENT);

    const resume = store.get('resumeAfterUpdate', null);
    store.del('resumeAfterUpdate');
    if (resume) {
      const i = Nova.playlist.findIndex((it) => it.key === resume.key);
      if (i >= 0) {
        if (Nova.index !== i) await Nova.load(i, false);
        const seek = () => { Nova.seekTo(resume.time); if (resume.playing) video.play().catch(() => osd('Press play to continue', 2500)); };
        if (video.readyState >= 1) seek(); else video.addEventListener('loadedmetadata', seek, { once: true });
      }
    }

    if (last && cmp(CURRENT, last) > 0) {
      let feed = store.get('feed', null);
      if (onWeb) { try { feed = await fetchFeed(new URL('version.json', document.baseURI).href); } catch { /* saved copy */ } }
      whatsNew(feed, last, false);
      if (resume) osd(`Updated to ${CURRENT} — back at ${fmt(resume.time)}`, 2500);
    }

    status(`Last checked ${ago(store.get('lastUpdateCheck', 0))}`);
    if (store.get('autoUpdate', true)) setTimeout(() => check(false), 4000);
  });

  setInterval(() => { if (store.get('autoUpdate', true)) check(false); }, CHECK_EVERY);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && store.get('autoUpdate', true) && Date.now() - store.get('lastUpdateCheck', 0) > RECHECK_AFTER) check(false);
  });
  window.addEventListener('online', () => { if (store.get('autoUpdate', true)) check(false); });

  // A new service worker taking over (e.g. updated in another tab) means new files: offer a reload.
  if ('serviceWorker' in navigator && onWeb) {
    let hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !offer) check(false);
      hadController = true;
    });
  }

  Nova.updater = { check, version: CURRENT, compare: cmp };
})();
