// Serves the game and passes each player's position to everyone in the same room.
// Nothing about players is stored except the owner's staff and ban list.
import http from 'node:http';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { createHash, timingSafeEqual } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const PORT = process.env.PORT || 3000;
const OWNER_KEY = process.env.OWNER_KEY || '';
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const DATA = process.env.DATA_DIR || path.join(path.dirname(PUBLIC), 'data');
const STAFF_FILE = path.join(DATA, 'staff.json');
const ROOM_MAX = 64, PRESENCE_MAX = 6000, ROOMS_PER_PLAYER = 4, TICK = 50, PLAYERS_MAX = 300;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const files = new Map();
async function load(file) {
  if (files.has(file)) return files.get(file);
  const body = await readFile(file), type = TYPES[path.extname(file)] || 'application/octet-stream';
  const f = { body, type, gz: /text|json|javascript/.test(type) ? gzipSync(body) : null, tag: '"' + createHash('sha256').update(body).digest('hex').slice(0, 20) + '"' };
  files.set(file, f);
  return f;
}

const server = http.createServer(async (req, res) => {
  const headers = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Permissions-Policy': 'camera=(), geolocation=()' };
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405, headers).end();
  let url;
  try { url = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return res.writeHead(400, headers).end(); }
  if (url === '/healthz') return res.writeHead(200, headers).end('ok');
  if (url.endsWith('/')) url += 'index.html';
  const file = path.join(PUBLIC, url);
  if (!file.startsWith(PUBLIC + path.sep) || url.includes('\0')) return res.writeHead(404, headers).end('Not found');
  let f;
  try { f = await load(file); } catch { return res.writeHead(404, headers).end('Not found'); }
  Object.assign(headers, { 'Content-Type': f.type, ETag: f.tag, 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding' });
  if (req.headers['if-none-match'] === f.tag) return res.writeHead(304, headers).end();
  const gz = f.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (gz) headers['Content-Encoding'] = 'gzip';
  const body = gz ? f.gz : f.body;
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers).end(req.method === 'HEAD' ? undefined : body);
});

let staff = { owner: '', devs: [], creators: [], bans: [] };
try { staff = { ...staff, ...JSON.parse(await readFile(STAFF_FILE, 'utf8')) }; } catch {}
async function saveStaff() {
  await mkdir(DATA, { recursive: true });
  await writeFile(STAFF_FILE + '.tmp', JSON.stringify(staff));
  await rename(STAFF_FILE + '.tmp', STAFF_FILE);
}

const hash = s => createHash('sha256').update(s).digest('hex');
const isOwnerKey = k => OWNER_KEY.length >= 12 && typeof k === 'string' && timingSafeEqual(Buffer.from(hash(k)), Buffer.from(hash(OWNER_KEY)));
const ids = (a, n) => Array.isArray(a) ? [...new Set(a.filter(x => typeof x === 'string' && /^p_[0-9a-f]{24}$/.test(x)))].slice(0, n) : [];
const sameSite = req => { try { return !req.headers.origin || new URL(req.headers.origin).host === req.headers.host; } catch { return false; } };

const rooms = new Map(); // name -> { players: Map(peer -> { c, state, size }), dirty: Map(peer -> patch) }
const players = new Map(); // peer -> connection
const say = (c, o) => { if (c.ws.readyState === 1) c.ws.send(typeof o === 'string' ? o : JSON.stringify(o)); };
const banned = c => !c.owner && staff.bans.includes(c.by);

function join(c, name) {
  if (typeof name !== 'string' || !/^(|[a-z0-9][a-z0-9_.-]{0,47})$/.test(name) || c.rooms.has(name)) return;
  const room = rooms.get(name) || { players: new Map(), dirty: new Map() };
  if (banned(c) || c.rooms.size >= ROOMS_PER_PLAYER || name && room.players.size >= ROOM_MAX) return say(c, { t: 'full', r: name });
  rooms.set(name, room);
  room.players.set(c.peer, { c, state: {} });
  room.dirty.set(c.peer, {});
  c.rooms.add(name);
  say(c, { t: 'peers', r: name, l: [...room.players].map(([id, p]) => [id, p.c.by, p.state]) });
}
function leave(c, name) {
  if (!c.rooms.delete(name)) return;
  const room = rooms.get(name);
  room.players.delete(c.peer); room.dirty.delete(c.peer);
  if (!room.players.size) return rooms.delete(name);
  const msg = JSON.stringify({ t: 'left', r: name, p: c.peer });
  for (const p of room.players.values()) say(p.c, msg);
}
function presence(c, name, d) {
  if (!c.rooms.has(name) || !d || typeof d !== 'object' || Array.isArray(d) || banned(c)) return;
  const room = rooms.get(name), p = room.players.get(c.peer), next = { ...p.state }, patch = {};
  for (const k of Object.keys(d)) {
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,11}$/.test(k)) continue;
    patch[k] = d[k];
    if (d[k] === null) delete next[k]; else next[k] = d[k];
  }
  if (JSON.stringify(next).length > PRESENCE_MAX) return;
  p.state = next;
  room.dirty.set(c.peer, { ...room.dirty.get(c.peer), ...patch });
}
async function setStaff(c, d) {
  if (!c.owner || !d || typeof d !== 'object') return say(c, { t: 'saved', ok: false });
  staff = { owner: c.by, devs: ids(d.devs, 50), creators: ids(d.creators, 100), bans: ids(d.bans, 200).filter(b => b !== c.by) };
  let ok = true;
  try { await saveStaff(); } catch (e) { ok = false; console.error('Could not save the staff list:', e.message); }
  say(c, { t: 'saved', ok });
  const msg = JSON.stringify({ t: 'staff', d: staff });
  for (const p of players.values()) { say(p, msg); if (banned(p)) for (const r of [...p.rooms]) leave(p, r); }
}

const wss = new WebSocketServer({ noServer: true, maxPayload: 16384, perMessageDeflate: { threshold: 512, zlibDeflateOptions: { level: 1 } } });
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/ws' || !sameSite(req) || wss.clients.size >= PLAYERS_MAX) return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
  wss.handleUpgrade(req, socket, head, ws => {
    const c = { ws, peer: '', by: '', owner: false, rooms: new Set(), alive: true, budget: 120 };
    const late = setTimeout(() => ws.terminate(), 10000);
    ws.conn = c;
    ws.on('pong', () => { c.alive = true; });
    ws.on('error', () => {});
    ws.on('close', () => {
      clearTimeout(late);
      for (const r of [...c.rooms]) leave(c, r);
      if (players.get(c.peer) === c) players.delete(c.peer);
    });
    ws.on('message', raw => {
      if (--c.budget < 0) return;
      let o; try { o = JSON.parse(raw); } catch { return; }
      if (!o || typeof o !== 'object') return;
      if (!c.peer) {
        if (o.t !== 'hello' || typeof o.secret !== 'string' || typeof o.page !== 'string' || o.secret.length < 32 || o.secret.length > 128 || o.page.length > 128) return ws.terminate();
        clearTimeout(late);
        c.by = 'p_' + hash('by:' + o.secret).slice(0, 24);
        const peer = hash('peer:' + o.secret + ':' + o.page).slice(0, 16), old = players.get(peer);
        if (old) { for (const r of [...old.rooms]) leave(old, r); old.ws.terminate(); }
        c.peer = peer;
        c.owner = isOwnerKey(o.owner);
        players.set(peer, c);
        say(c, { t: 'me', peer, by: c.by, owner: c.owner });
        say(c, { t: 'staff', d: staff });
      } else if (o.t === 'p') presence(c, o.r, o.d);
      else if (o.t === 'join') join(c, o.r);
      else if (o.t === 'leave') leave(c, o.r);
      else if (o.t === 'staff') setStaff(c, o.d);
    });
  });
});

setInterval(() => {
  for (const [name, room] of rooms) {
    if (!room.dirty.size) continue;
    const l = [];
    for (const [id, patch] of room.dirty) l.push([id, room.players.get(id).c.by, patch]);
    room.dirty.clear();
    const msg = JSON.stringify({ t: 'p', r: name, l });
    for (const p of room.players.values()) {
      // Someone whose connection cannot keep up is cut off, and their game connects again by itself.
      if (p.c.ws.bufferedAmount > 2e6) p.c.ws.terminate(); else say(p.c, msg);
    }
  }
}, TICK);
setInterval(() => { for (const p of players.values()) p.budget = 120; }, 1000);
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.conn.alive) ws.terminate(); else { ws.conn.alive = false; ws.ping(); } }
}, 30000);

server.listen(PORT, () => console.log(`Crazy jungle is running on port ${server.address().port}`));
process.on('SIGTERM', () => { for (const ws of wss.clients) ws.close(1001); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); });
