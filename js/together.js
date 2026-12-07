/* Watch together: peer-to-peer rooms (WebRTC via PeerJS) that sync play/pause/seek/speed and carry a chat. */
(() => {
  'use strict';
  const { ui, store, osd, video, fmt } = Nova;

  const PEERJS = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';
  const PREFIX = 'novaplayer-room-';
  let peer = null, role = null, room = null;
  const conns = new Map();       // peerId -> { conn, name }
  let heartbeat = null;
  let connecting = false;        // a room is being created or joined
  let session = 0;               // goes up on every leave(), so late answers from an old attempt are dropped
  let joinTimer = null;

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
    s.crossOrigin = 'anonymous'; // a readable (CORS) response, so the offline cache can keep it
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

  /* ---------- what other people send is never trusted as it is ---------- */
  const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');
  function cleanSync(m) {
    const time = +m.time, rate = +m.rate;
    if (typeof m.time !== 'number' || typeof m.rate !== 'number' || !isFinite(time) || !isFinite(rate) || time < 0) return null;
    if (typeof m.playing !== 'boolean') return null;
    return {
      t: 'sync', playing: m.playing, time, rate: Nova.clamp(rate, 0.1, 4),
      title: clean(m.title, 200), sentAt: typeof m.sentAt === 'number' && isFinite(m.sentAt) ? m.sentAt : 0,
      heartbeat: m.heartbeat === true,
    };
  }

  /* ---------- telling our own actions from the echo of a remote command ---------- */
  // Applying a remote command makes the video fire the same events a user action would. Each such event
  // is expected once and then ignored, however long it takes to arrive (a slow seek can take seconds);
  // everything else the user does is still sent, even right after a remote command.
  const EXPECT_MS = 15000; // safety net in case the expected event never comes
  const expect = { play: 0, pause: 0, seeked: 0, ratechange: 0 };
  const expectEvent = (type) => { expect[type] = Date.now() + EXPECT_MS; };
  let remoteTarget = null, remoteTargetAt = 0;

  function applySync(m, from) {
    if (m.title && Nova.current() && m.title !== Nova.current().name && from) {
      chat('', `${from} is watching “${m.title}”. Open the same video to stay in sync.`, true);
    }
    // The room's speed is used while in the room, but it does not replace the speed you chose for yourself.
    if (Math.abs(video.playbackRate - m.rate) > 0.001) { expectEvent('ratechange'); Nova.setSpeed(m.rate, true, true); }
    const ready = video.readyState >= 1;
    let target = m.time + (m.playing ? 0.15 : 0); // allow for network latency
    if (isFinite(video.duration)) target = Math.min(target, video.duration);
    if (ready && Math.abs(video.currentTime - target) > (m.heartbeat ? 1.2 : 0.35)) {
      expectEvent('seeked');
      remoteTarget = target; remoteTargetAt = Date.now();
      video.currentTime = target;
    }
    if (m.playing && video.paused && !video.ended) {
      expectEvent('play');
      video.play().catch(() => { expect.play = 0; osd('Press play to join the room’s playback', 2500); });
    }
    if (!m.playing && !video.paused) { expectEvent('pause'); video.pause(); }
  }

  const lastSync = new Map(); // who acted -> sentAt of the newest command applied from them

  function handle(m, fromId) {
    const c = conns.get(fromId);
    if (!c) return;
    const fromName = c.name || 'Someone';
    if (m.t === 'hello') {
      if (c.name !== null) return; // only the first introduction counts
      c.name = clean(m.name, 24) || 'Guest';
      if (role === 'host') {
        chat('', c.name + ' joined', true);
        send({ t: 'system', text: c.name + ' joined' }, fromId);
        c.conn.send(snapshot());
        broadcastPeople();
      }
      return;
    }
    if (m.t === 'sync') {
      const sync = cleanSync(m);
      if (!sync) return;
      // The host knows who is on each connection; guests take the host's word for who acted.
      const by = role === 'host' ? fromName : (clean(m.by, 24) || fromName);
      const origin = role === 'host' ? fromId : (clean(m.origin, 80) || fromId);
      // A command that was overtaken by a newer one from the same person is dropped.
      if (sync.sentAt && sync.sentAt < (lastSync.get(origin) || 0)) return;
      if (sync.sentAt) lastSync.set(origin, sync.sentAt);
      applySync(sync, sync.heartbeat ? null : by);
      if (role === 'host') send({ ...sync, by, origin }, fromId);
      if (!sync.heartbeat) osd(by + (sync.playing ? ' played' : ' paused') + ' at ' + fmt(sync.time), 1500);
      return;
    }
    if (m.t === 'chat') {
      const text = clean(m.text, 300);
      if (!text) return;
      const from = role === 'host' ? fromName : (clean(m.from, 24) || fromName);
      chat(from, text);
      if (role === 'host') send({ t: 'chat', from, text }, fromId);
      return;
    }
    // Room announcements and the list of people only ever come from the host.
    if (role !== 'guest') return;
    if (m.t === 'system') { const text = clean(m.text, 200); if (text) chat('', text, true); return; }
    if (m.t === 'people' && Array.isArray(m.list)) {
      const list = m.list.slice(0, 50).map((n) => clean(n, 40)).filter(Boolean);
      ui.partyPeople.textContent = 'In the room: ' + list.join(', ');
    }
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
      lastSync.delete(conn.peer);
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
  function local(e) {
    if (!room) return;
    const now = Date.now();
    if (expect[e.type] > now) { expect[e.type] = 0; return; } // the echo of a remote command
    expect[e.type] = 0;
    // A seek that lands exactly where the room just sent us is that command finishing (again), not a new action.
    if (e.type === 'seeked' && remoteTarget !== null && now - remoteTargetAt < EXPECT_MS && Math.abs(video.currentTime - remoteTarget) < 0.1) return;
    // Closing or switching the video pauses it; that is not a "pause" for the room.
    if (e.type === 'pause' && video.readyState === 0) return;
    clearTimeout(pending);
    const go = () => { if (!room) return; lastSent = Date.now(); send({ ...snapshot(), by: myName() }); };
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
      let opened = false;
      p.on('open', () => { opened = true; res(p); });
      p.on('error', (err) => {
        if (opened) { if (peer === p) status('Connection problem: ' + (err.type || err.message)); return; }
        try { p.destroy(); } catch { /* ignore */ } // never leave a half-open connection behind
        rej(err);
      });
    });
  }

  async function create() {
    if (peer || connecting) return;
    connecting = true;
    const mine = session;
    try {
      status('Creating room…');
      let p = null, c = null;
      for (let tries = 0; tries < 3 && !p; tries++) {
        c = code();
        try { p = await createPeer(PREFIX + c); } catch (err) {
          if (mine !== session) return;
          if (err.type !== 'unavailable-id') { status('Could not create a room: ' + (err.type || err.message)); return; }
        }
        if (mine !== session) { try { p?.destroy(); } catch { /* ignore */ } return; }
      }
      if (!p) { status('Could not create a room. Try again.'); return; }
      peer = p; room = c;
      role = 'host';
      peer.on('connection', attach);
      peer.on('disconnected', () => { if (peer === p) { status('Reconnecting…'); p.reconnect(); } });
      clearInterval(heartbeat);
      heartbeat = setInterval(() => { if (conns.size) send({ ...snapshot(), heartbeat: true }); }, 4000);
      activeUI(true);
      broadcastPeople();
      status('Share the room code with friends. They need NovaPlayer and the same video.');
      chat('', 'Room ' + room + ' created.', true);
    } finally { connecting = false; }
  }

  async function join(c) {
    if (peer || connecting) return;
    c = c.trim().toUpperCase().replace(/^.*ROOM-/i, '');
    if (!/^[A-Z0-9]{4,12}$/.test(c)) { status('Enter the room code you were given.'); return; }
    connecting = true;
    const mine = session;
    try {
      status('Joining room ' + c + '…');
      let p;
      try { p = await createPeer(); } catch (err) { if (mine === session) status('Could not connect: ' + (err.type || err.message)); return; }
      if (mine !== session) { try { p.destroy(); } catch { /* ignore */ } return; }
      peer = p;
      role = 'guest';
      const conn = peer.connect(PREFIX + c, { reliable: true });
      const notFound = () => { if (peer !== p) return; leave(); status('Room ' + c + ' not found.'); };
      clearTimeout(joinTimer);
      joinTimer = setTimeout(() => { if (!conn.open) notFound(); }, 12000);
      peer.on('error', (err) => { if (err.type === 'peer-unavailable') notFound(); });
      conn.on('open', () => {
        if (peer !== p) return;
        clearTimeout(joinTimer);
        room = c;
        activeUI(true);
        status('Connected. Playback is now in sync.');
        chat('', 'You joined room ' + c + '.', true);
      });
      attach(conn);
    } finally { connecting = false; }
  }

  function leave() {
    session++;
    clearTimeout(joinTimer);
    clearTimeout(pending);
    clearInterval(heartbeat);
    heartbeat = null;
    for (const { conn } of conns.values()) try { conn.close(); } catch { /* ignore */ }
    conns.clear();
    lastSync.clear();
    expect.play = expect.pause = expect.seeked = expect.ratechange = 0;
    remoteTarget = null;
    if (peer) { try { peer.destroy(); } catch { /* ignore */ } }
    peer = null; role = null; room = null;
    activeUI(false);
    ui.partyPeople.textContent = '';
  }

  ui.partyCreate.addEventListener('click', () => { create().catch((e) => status(e.message)); });
  ui.partyJoinForm.addEventListener('submit', (e) => { e.preventDefault(); join(ui.partyCode.value).catch((er) => status(er.message)); });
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
