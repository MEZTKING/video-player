/* Watch together: peer-to-peer rooms (WebRTC via PeerJS) that sync play/pause/seek/speed and carry a chat. */
(() => {
  'use strict';
  const { ui, store, osd, video, fmt } = Nova;

  const PEERJS = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';
  const PREFIX = 'novaplayer-room-';
  let peer = null, role = null, room = null;
  const conns = new Map();       // peerId -> { conn, name }
  let suppressUntil = 0;         // ignore our own video events caused by remote commands
  let heartbeat = null;

  const myName = () => (ui.partyName.value.trim() || 'Guest').slice(0, 24);
  ui.partyName.value = store.get('partyName', '');
  ui.partyName.addEventListener('change', () => store.set('partyName', ui.partyName.value.trim()));

  const status = (t) => { ui.partyStatus.textContent = t || ''; };
  const code = () => Math.random().toString(36).slice(2, 8).toUpperCase();

  let libP;
  const loadLib = () => libP ||= new Promise((res, rej) => {
    if (window.Peer) { res(); return; }
    const s = document.createElement('script');
    s.src = PEERJS; s.onload = res;
    s.onerror = () => { libP = null; rej(new Error('Could not load PeerJS')); };
    document.head.appendChild(s);
  });

  /* ---------- chat ---------- */
  function chat(from, text, system) {
    const li = document.createElement('li');
    if (system) { li.className = 'system'; li.textContent = text; }
    else {
      const b = document.createElement('b');
      b.textContent = from + ': ';
      li.append(b, document.createTextNode(text));
    }
    ui.partyChat.appendChild(li);
    ui.partyChat.scrollTop = ui.partyChat.scrollHeight;
    if (!system && !ui.partyChat.closest('.pane').classList.contains('active')) osd('💬 ' + from + ': ' + text.slice(0, 40), 2000);
  }

  /* ---------- messaging ---------- */
  const send = (msg, except) => {
    for (const [id, c] of conns) if (id !== except && c.conn.open) c.conn.send(msg);
  };
  const snapshot = () => ({
    t: 'sync', playing: !video.paused, time: video.currentTime, rate: video.playbackRate,
    title: Nova.current()?.name || '', sentAt: Date.now(),
  });

  function applySync(m, from) {
    // Only mute our own event echo when this command really changes playback,
    // so a no-op heartbeat never swallows something the user just did.
    const mute = () => { suppressUntil = Date.now() + 700; };
    if (m.title && Nova.current() && m.title !== Nova.current().name && from) {
      chat('', `${from} is watching “${m.title}”. Open the same video to stay in sync.`, true);
    }
    if (video.playbackRate !== m.rate) { mute(); Nova.setSpeed(m.rate, true); }
    const target = m.time + (m.playing ? 0.15 : 0); // allow for network latency
    if (Math.abs(video.currentTime - target) > (m.heartbeat ? 1.2 : 0.35)) { mute(); video.currentTime = target; }
    if (m.playing && video.paused) { mute(); video.play().catch(() => osd('Press play to join the room’s playback', 2500)); }
    if (!m.playing && !video.paused) { mute(); video.pause(); }
  }

  function handle(m, fromId) {
    const c = conns.get(fromId);
    const fromName = c?.name || 'Someone';
    if (m.t === 'hello' && c) {
      c.name = String(m.name).slice(0, 24) || 'Guest';
      if (role === 'host') {
        chat('', c.name + ' joined', true);
        send({ t: 'system', text: c.name + ' joined' }, fromId);
        c.conn.send(snapshot());
        broadcastPeople();
      }
      return;
    }
    if (m.t === 'sync') {
      applySync(m, m.heartbeat ? null : (m.by || fromName));
      if (role === 'host') send({ ...m, by: m.by || fromName }, fromId);
      if (!m.heartbeat) osd((m.by || fromName) + (m.playing ? ' played' : ' paused') + ' at ' + fmt(m.time), 1500);
      return;
    }
    if (m.t === 'chat') {
      const from = role === 'host' ? fromName : m.from;
      chat(from, String(m.text).slice(0, 300));
      if (role === 'host') send({ t: 'chat', from, text: m.text }, fromId);
      return;
    }
    if (m.t === 'system') { chat('', m.text, true); return; }
    if (m.t === 'people') { ui.partyPeople.textContent = 'In the room: ' + m.list.join(', '); }
  }

  function broadcastPeople() {
    const list = [myName() + ' (host)', ...[...conns.values()].map((c) => c.name || 'Guest')];
    ui.partyPeople.textContent = 'In the room: ' + list.join(', ');
    send({ t: 'people', list });
  }

  function attach(conn) {
    conns.set(conn.peer, { conn, name: null });
    conn.on('data', (m) => { if (m && typeof m === 'object') handle(m, conn.peer); });
    conn.on('open', () => conn.send({ t: 'hello', name: myName() }));
    conn.on('close', () => {
      if (!peer) return; // we left ourselves
      const c = conns.get(conn.peer);
      conns.delete(conn.peer);
      if (role === 'host') {
        chat('', (c?.name || 'Someone') + ' left', true);
        send({ t: 'system', text: (c?.name || 'Someone') + ' left' });
        broadcastPeople();
      } else {
        chat('', 'The host closed the room.', true);
        leave();
      }
    });
  }

  /* ---------- local events -> room ---------- */
  let lastSent = 0, pending = null;
  function local() {
    if (!room || Date.now() < suppressUntil) return;
    const now = Date.now();
    clearTimeout(pending);
    const go = () => { lastSent = Date.now(); send({ ...snapshot(), by: myName() }); };
    if (now - lastSent > 200) go(); else pending = setTimeout(go, 200);
  }
  ['play', 'pause', 'seeked', 'ratechange'].forEach((e) => video.addEventListener(e, local));

  /* ---------- room lifecycle ---------- */
  function activeUI(on) {
    ui.partyIdle.hidden = on;
    ui.partyActive.hidden = !on;
    ui.partyChatForm.hidden = !on;
    ui.partyRoom.textContent = room || '';
  }

  async function createPeer(id) {
    await loadLib();
    return new Promise((res, rej) => {
      const p = new window.Peer(id, { debug: 0 });
      p.on('open', () => res(p));
      p.on('error', (err) => { if (!peer) rej(err); else { status('Connection problem: ' + (err.type || err.message)); } });
    });
  }

  async function create() {
    status('Creating room…');
    for (let tries = 0; tries < 3 && !peer; tries++) {
      const c = code();
      try { peer = await createPeer(PREFIX + c); room = c; } catch (err) {
        if (err.type !== 'unavailable-id') { status('Could not create a room: ' + (err.type || err.message)); return; }
      }
    }
    if (!peer) { status('Could not create a room. Try again.'); return; }
    role = 'host';
    peer.on('connection', attach);
    peer.on('disconnected', () => { status('Reconnecting…'); peer.reconnect(); });
    heartbeat = setInterval(() => { if (conns.size) send({ ...snapshot(), heartbeat: true }); }, 4000);
    activeUI(true);
    broadcastPeople();
    status('Share the room code with friends. They need NovaPlayer and the same video.');
    chat('', 'Room ' + room + ' created.', true);
  }

  async function join(c) {
    c = c.trim().toUpperCase().replace(/^.*ROOM-/i, '');
    if (!/^[A-Z0-9]{4,12}$/.test(c)) { status('Enter the room code you were given.'); return; }
    status('Joining room ' + c + '…');
    try { peer = await createPeer(); } catch (err) { status('Could not connect: ' + (err.type || err.message)); return; }
    role = 'guest';
    const conn = peer.connect(PREFIX + c, { reliable: true });
    const timeout = setTimeout(() => { if (!conn.open) { status('Room ' + c + ' not found.'); leave(); } }, 12000);
    peer.on('error', (err) => { if (err.type === 'peer-unavailable') { clearTimeout(timeout); status('Room ' + c + ' not found.'); leave(); } });
    conn.on('open', () => {
      clearTimeout(timeout);
      room = c;
      activeUI(true);
      status('Connected. Playback is now in sync.');
      chat('', 'You joined room ' + c + '.', true);
    });
    attach(conn);
  }

  function leave() {
    clearInterval(heartbeat);
    heartbeat = null;
    for (const { conn } of conns.values()) try { conn.close(); } catch { /* ignore */ }
    conns.clear();
    if (peer) { try { peer.destroy(); } catch { /* ignore */ } }
    peer = null; role = null; room = null;
    activeUI(false);
    ui.partyPeople.textContent = '';
  }

  ui.partyCreate.addEventListener('click', () => { if (!peer) create().catch((e) => status(e.message)); });
  ui.partyJoinForm.addEventListener('submit', (e) => { e.preventDefault(); if (!peer) join(ui.partyCode.value).catch((er) => status(er.message)); });
  ui.partyLeave.addEventListener('click', () => { leave(); status('You left the room.'); });
  ui.partyCopy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(room); osd('Room code copied'); } catch { osd('Room code: ' + room, 3000); }
  });
  ui.partyChatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = ui.partyMsg.value.trim();
    if (!text || !room) return;
    ui.partyMsg.value = '';
    chat(myName(), text);
    send({ t: 'chat', from: myName(), text });
  });
  window.addEventListener('beforeunload', leave);

  Nova.together = { get room() { return room; }, get role() { return role; } };
})();
