/* The game was first written for claude.ai and asks window.claude.use(name) for
   multiplayer ("room"), identity ("user"), the staff list ("db") and saving
   videos ("downloads"). This file answers those calls with our own server. */
(() => {
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  const random = () => [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join('');

  // A private random key kept on this device. The server only ever shows others a hash of it.
  let secret = store.get('cj-secret');
  if (!secret) { secret = random(); store.set('cj-secret', secret); }
  const page = random();

  // The owner opens the game once with #owner=KEY to unlock the staff tools on this device.
  const m = /^#owner=(.+)$/.exec(location.hash);
  if (m) {
    let key = m[1];
    try { key = decodeURIComponent(key); } catch {}
    store.set('cj-owner', key);
    history.replaceState(null, '', location.pathname);
  }

  let ws = null, up = false, tries = 0, me = null, started = false;
  let ready, giveUp;
  const online = new Promise(r => { ready = () => r(true); giveUp = () => r(false); });
  const rooms = new Map(), staffWatchers = new Set(), staffWaits = [];
  let staff = null;
  const send = o => { if (up && ws.readyState === 1) ws.send(JSON.stringify(o)); };

  function makeRoom(name) {
    const mine = {}, sent = new Map(), peers = new Map(), handlers = new Set(), joining = [];
    let list = Object.freeze([]), left = [], queued = false, sendQueued = false, gone = false;

    const peerOf = (id, by, presence) => Object.freeze({
      peer: id, by, isMe: by === me.by, sameTab: id === me.peer, kind: 'viewer', guest: false,
      presence: Object.freeze(presence), updatedAt: Date.now(),
    });
    // Not requestAnimationFrame: the page's own frames stop while a headset session runs.
    function changed() {
      list = Object.freeze([...peers.values()]);
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        const change = { peers: list, joined: [], updated: [], left };
        left = [];
        for (const fn of handlers) { try { fn(change); } catch (e) { console.error(e); } }
      });
    }
    function flush() {
      sendQueued = false;
      if (!up || gone) return;
      const d = {};
      let any = false;
      for (const k in mine) {
        const v = JSON.stringify(mine[k]);
        if (sent.get(k) !== v) { sent.set(k, v); d[k] = mine[k]; any = true; }
      }
      for (const k of [...sent.keys()]) if (!(k in mine)) { sent.delete(k); d[k] = null; any = true; }
      if (any) send({ t: 'p', r: name, d });
    }
    const api = {
      name,
      async presence(patch) {
        for (const k in patch) { if (patch[k] == null) delete mine[k]; else mine[k] = patch[k]; }
        if (!sendQueued) { sendQueued = true; queueMicrotask(flush); }
      },
      peers: () => list,
      onPeers(fn) { handlers.add(fn); if (peers.size) changed(); return () => handlers.delete(fn); },
      connected: () => up,
      async leave() { if (gone || !name) return; gone = true; handlers.clear(); rooms.delete(name); send({ t: 'leave', r: name }); },
    };
    const room = {
      api,
      connect() { sent.clear(); send({ t: 'join', r: name }); },
      waitJoin: () => new Promise((ok, no) => joining.push({ ok, no })),
      refuse() { gone = true; rooms.delete(name); joining.splice(0).forEach(j => j.no(new Error('refused'))); },
      snapshot(all) {
        const now = new Set(all.map(a => a[0]));
        for (const [id, p] of peers) if (!now.has(id)) { peers.delete(id); left.push(p); }
        for (const [id, by, pr] of all) peers.set(id, peerOf(id, by, pr));
        changed(); flush();
        joining.splice(0).forEach(j => j.ok(api));
      },
      update(all) {
        for (const [id, by, d] of all) {
          const next = { ...(peers.get(id)?.presence) };
          for (const k in d) { if (d[k] === null) delete next[k]; else next[k] = d[k]; }
          peers.set(id, peerOf(id, by, next));
        }
        changed();
      },
      drop(id) { const p = peers.get(id); if (p) { peers.delete(id); left.push(p); changed(); } },
    };
    return room;
  }

  const lobby = makeRoom('');
  rooms.set('', lobby);
  lobby.api.join = async name => {
    if (rooms.has(name)) return rooms.get(name).api;
    if (!up) throw new Error('offline');
    const room = makeRoom(name);
    rooms.set(name, room);
    const joined = room.waitJoin();
    room.connect();
    const timer = setTimeout(() => { send({ t: 'leave', r: name }); room.refuse(); }, 10000);
    try { return await joined; } finally { clearTimeout(timer); }
  };

  function onMessage(e) {
    let o; try { o = JSON.parse(e.data); } catch { return; }
    if (o.t === 'me') {
      me = o; up = true; tries = 0;
      for (const r of rooms.values()) r.connect();
      ready();
    } else if (o.t === 'peers') rooms.get(o.r)?.snapshot(o.l);
    else if (o.t === 'p') rooms.get(o.r)?.update(o.l);
    else if (o.t === 'left') rooms.get(o.r)?.drop(o.p);
    else if (o.t === 'full') rooms.get(o.r)?.refuse();
    else if (o.t === 'staff') { staff = o.d; for (const fn of staffWatchers) fn(snap(staff)); }
    else if (o.t === 'saved') staffWaits.shift()?.(o.ok);
  }
  function connect() {
    started = true;
    ws = new WebSocket(location.origin.replace(/^http/, 'ws') + '/ws');
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', secret, page, owner: store.get('cj-owner') || undefined }));
    ws.onmessage = onMessage;
    ws.onclose = () => {
      up = false;
      staffWaits.splice(0).forEach(f => f(false));
      if (++tries >= 6 && !me) giveUp();
      setTimeout(connect, Math.min(15000, 500 * 2 ** tries) * (0.7 + Math.random() * 0.6));
    };
  }

  const snap = d => ({ exists: !!d, data: () => d || undefined, metadata: { fromCache: false } });
  const staffDoc = {
    async get() { return staff ? snap(staff) : { ...snap(null), metadata: { fromCache: true } }; },
    onSnapshot(fn) { staffWatchers.add(fn); if (staff) fn(snap(staff)); return () => staffWatchers.delete(fn); },
    set: d => new Promise((ok, no) => {
      if (!up) return no(new Error('offline'));
      staffWaits.push(saved => saved ? ok() : no(new Error('not saved')));
      send({ t: 'staff', d });
    }),
  };
  // Friends are already kept on the device by the game itself, so there is nothing more to store.
  const localDoc = { get: async () => snap(null), set: async () => {}, onSnapshot: () => () => {} };

  const services = {
    room: lobby.api,
    user: { isOwner: async () => !!me.owner, id: async () => me.by },
    db: { doc: path => path === 'staff/list' ? staffDoc : localDoc },
  };
  const downloads = {
    async save({ filename, data }) {
      const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
      const a = document.createElement('a');
      a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      return { status: 'saved' };
    },
  };
  window.claude = Object.freeze({
    async use(name) {
      if (name === 'downloads') return downloads;
      if (!Object.hasOwn(services, name)) return null;
      if (!started) connect();
      return await online ? services[name] : null;
    },
  });
})();
