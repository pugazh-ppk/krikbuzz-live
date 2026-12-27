import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';

const PORT = 3111, base = `http://localhost:${PORT}/api`, m = '/matches/demo';
let server, admin, fan;
async function call(path, body, token) {
  const r = await fetch(base + path, body && { method: 'POST', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });
  return { status: r.status, data: await r.json() };
}
const signup = async n => (await call('/auth/signup', { email: `${n}@t.com`, password: 'secret123', name: n })).data.token;

before(async () => {
  server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(PORT), GROQ_API_KEY: '',
    DB: join(tmpdir(), `kb-${Date.now()}.db`), ADMIN_EMAIL: 'admin@t.com', ADMIN_PASSWORD: 'adminpass' } });
  await new Promise((ok, fail) => { server.stdout.once('data', ok); server.once('exit', () => fail(new Error('server did not start'))); });
  admin = (await call('/auth/login', { email: 'admin@t.com', password: 'adminpass' })).data.token;
  fan = await signup('fan');
});
after(() => server.kill());

test('health', async () => assert.deepEqual((await call('/health')).data, { status: 'ok' }));
test('wrong password is rejected', async () =>
  assert.equal((await call('/auth/login', { email: 'fan@t.com', password: 'nope' })).status, 401));
test('only admin can simulate', async () => {
  assert.equal((await call(m + '/simulate', {}, fan)).status, 403);
  assert.equal((await call(m + '/simulate', {}, admin)).status, 200);
});
test('websocket replays missed balls in order', async () => {
  for (let i = 0; i < 3; i++) await call(m + '/simulate', {}, admin);
  const seqs = [];
  const ws = new WebSocket(`ws://localhost:${PORT}/ws?matchId=demo&since=1`);
  await new Promise(done => ws.on('message', d => {
    const x = JSON.parse(d);
    if (x.type === 'ball') seqs.push(x.seq);
    if (seqs.length === 3) done();
  }));
  ws.close();
  assert.deepEqual(seqs, [2, 3, 4]);
});
test('one prediction per over', async () => {
  const { innings, over } = (await call('/matches')).data.matches[0].openOver;
  const body = { innings, over, bucket: '6-10' };
  assert.equal((await call(m + '/predictions', body, fan)).status, 201);
  assert.equal((await call(m + '/predictions', body, fan)).status, 409);
});
test('abuse is blocked', async () =>
  assert.equal((await call(m + '/chat', { text: 'you idiot' }, fan)).status, 422));
test('chat is rate limited', async () => {
  const t = await signup('chatty');
  for (let i = 0; i < 5; i++) assert.equal((await call(m + '/chat', { text: 'hi' }, t)).status, 201);
  assert.equal((await call(m + '/chat', { text: 'hi' }, t)).status, 429);
});
test('ask refuses what the data cannot answer', async () =>
  assert.match((await call(m + '/ask', { question: 'who will win?' }, fan)).data.answer, /can't answer/));
