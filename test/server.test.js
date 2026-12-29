import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

const PORT = 3977, KEY = 'test-owner-key-123';
let proc;
test.before(async () => {
  proc = spawn('node', ['server.js'], { env: { ...process.env, PORT, OWNER_KEY: KEY, DATA_DIR: await mkdtemp(path.join(tmpdir(), 'cj-')) } });
  await new Promise(r => proc.stdout.once('data', r));
});
test.after(() => proc.kill());

async function player(n, extra = {}) {
  const ws = new WebSocket(`ws://localhost:${PORT}/ws`), seen = [];
  ws.on('message', m => seen.push(JSON.parse(m)));
  await new Promise((r, no) => { ws.on('open', r); ws.on('error', no); });
  const send = o => ws.send(JSON.stringify(o));
  const wait = async f => { for (let i = 0; i < 100; i++) { const m = seen.find(f); if (m) return m; await new Promise(r => setTimeout(r, 20)); } throw new Error('timed out: ' + f); };
  send({ t: 'hello', secret: String(n).repeat(40), page: 'x', ...extra });
  return { ws, send, wait, seen, me: await wait(m => m.t === 'me') };
}

test('players in a room see each other, and see them leave', async () => {
  const a = await player(1), b = await player(2);
  a.send({ t: 'join', r: 'gw-test' }); b.send({ t: 'join', r: 'gw-test' });
  await b.wait(m => m.t === 'peers');
  a.send({ t: 'p', r: 'gw-test', d: { x: 1 } });
  await b.wait(m => m.t === 'p' && m.l.some(p => p[0] === a.me.peer && p[1] === a.me.by && p[2].x === 1));
  a.ws.close();
  await b.wait(m => m.t === 'left' && m.p === a.me.peer);
  b.ws.close();
});

test('rooms are separate', async () => {
  const a = await player(3), b = await player(4);
  a.send({ t: 'join', r: 'gw-one' }); b.send({ t: 'join', r: 'gw-two' });
  a.send({ t: 'p', r: 'gw-one', d: { x: 5 } });
  await new Promise(r => setTimeout(r, 200));
  assert.ok(!b.seen.some(m => m.t === 'p' && m.l.some(p => p[0] === a.me.peer)));
  a.ws.close(); b.ws.close();
});

test('only the owner key gives staff rights, and bans are enforced', async () => {
  const fake = await player(5, { owner: 'wrong-key-wrong' }), owner = await player(6, { owner: KEY }), bad = await player(7);
  assert.equal(fake.me.owner, false); assert.equal(owner.me.owner, true);
  fake.send({ t: 'staff', d: { owner: fake.me.by, bans: [] } });
  assert.equal((await fake.wait(m => m.t === 'saved')).ok, false);
  owner.send({ t: 'staff', d: { bans: [bad.me.by] } });
  assert.equal((await owner.wait(m => m.t === 'saved')).ok, true);
  bad.send({ t: 'join', r: '' });
  await bad.wait(m => m.t === 'full');
  for (const p of [fake, owner, bad]) p.ws.close();
});

test('junk does not crash it, and other sites cannot connect', async () => {
  const a = await player(8);
  for (const j of ['{', 'null', '[]', '{"t":"p","r":"nope","d":{}}', '{"t":"join","r":{}}', '{"t":"p","r":"","d":null}']) a.ws.send(j);
  assert.equal((await fetch(`http://localhost:${PORT}/healthz`)).status, 200);
  assert.equal((await fetch(`http://localhost:${PORT}/..%2fserver.js`)).status, 404);
  await assert.rejects(new Promise((ok, no) => new WebSocket(`ws://localhost:${PORT}/ws`, { origin: 'https://evil.example' }).on('open', ok).on('error', no)));
  a.ws.close();
});
