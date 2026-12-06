/* Installable app: registers the service worker (offline support) and shows an Install button when offered. */
(() => {
  'use strict';
  const { ui, osd } = Nova;

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch((err) => console.warn('[Nova] service worker not registered', err));
    });
  }

  let deferred = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    ui.installBtn.hidden = false;
    ui.installNote.textContent = 'Install NovaPlayer to use it offline and open videos with it from your file manager.';
  });
  ui.installBtn.addEventListener('click', async () => {
    if (!deferred) return;
    deferred.prompt();
    const { outcome } = await deferred.userChoice;
    deferred = null;
    ui.installBtn.hidden = true;
    if (outcome === 'accepted') osd('NovaPlayer installed');
  });
  window.addEventListener('appinstalled', () => {
    ui.installBtn.hidden = true;
    ui.installNote.textContent = 'NovaPlayer is installed. Right-click a video file → Open with → NovaPlayer.';
  });
  if (matchMedia('(display-mode: standalone)').matches) {
    ui.installNote.textContent = 'You are using the installed app. It works offline for local files.';
  }
})();
