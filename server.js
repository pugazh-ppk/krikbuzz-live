import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import { DatabaseSync } from 'node:sqlite';

const { GROQ_API_KEY: KEY, SECRET = crypto.randomBytes(32).toString('hex'), ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
const OVERS = 5, BUCKETS = ['0-5', '6-10', '11+'];
const TEAMS = [
  { name: 'Chennai', bat: 'Arun,Bala,Charan,Dinesh,Eswar,Farook,Ganesh,Hari,Irfan,Jeeva,Kumar'.split(','), bowl: ['Mani', 'Naveen', 'Prabhu'] },
  { name: 'Mumbai', bat: 'Rohan,Sameer,Tejas,Uday,Varun,Yash,Aman,Nikhil,Om,Parth,Qadir'.split(','), bowl: ['Vikram', 'Sanjay', 'Deepak'] }
];

const db = new DatabaseSync(process.env.DB || 'krikbuzz.db');
db.exec(`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE, name TEXT, pass TEXT, role TEXT);
CREATE TABLE IF NOT EXISTS balls(seq INTEGER PRIMARY KEY, cycle INT, innings INT, over INT, ball INT, batter TEXT, bowler TEXT, runs INT, extra INT, wicket INT, commentary TEXT);
CREATE TABLE IF NOT EXISTS preds(user_id INT, cycle INT, innings INT, over INT, bucket TEXT, points INT, UNIQUE(user_id,cycle,innings,over));
CREATE TABLE IF NOT EXISTS chat(id INTEGER PRIMARY KEY, name TEXT, text TEXT, at INT);`);
const all = (q, ...p) => db.prepare(q).all(...p);
const one = (q, ...p) => db.prepare(q).get(...p);
const run = (q, ...p) => db.prepare(q).run(...p);

// auth
const hash = (pw, salt = crypto.randomBytes(16).toString('hex')) => salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex');
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const sign = d => crypto.createHmac('sha256', SECRET).update(d).digest('base64url');
const session = u => {
  const d = Buffer.from(JSON.stringify({ id: u.id, exp: Date.now() + 864e5 })).toString('base64url');
  return { token: `${d}.${sign(d)}`, user: { id: u.id, email: u.email, name: u.name, role: u.role } };
};
function auth(req, res, next) {
  const [d, s = ''] = (req.headers.authorization || '').replace('Bearer ', '').split('.');
  if (d && same(s, sign(d))) {
    const p = JSON.parse(Buffer.from(d, 'base64url'));
    if (p.exp > Date.now()) req.user = one('SELECT * FROM users WHERE id=?', p.id);
  }
  req.user ? next() : res.status(401).json({ error: 'Login required' });
}
if (ADMIN_EMAIL && ADMIN_PASSWORD) run('INSERT OR IGNORE INTO users(email,name,pass,role) VALUES(?,?,?,?)', ADMIN_EMAIL, 'Admin', hash(ADMIN_PASSWORD), 'admin');

// AI
async function llm(system, user) {
  if (!KEY) return null;
  try {
    const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'openrouter/free', reasoning_effort: 'low', max_completion_tokens: 400,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }] })
    });
    if (!r.ok) console.log(r.status, await r.text()); return r.ok ? (await r.json()).choices[0].message.content?.trim() || null : null;
  } catch { return null; }
}

// match engine
const inningsBalls = (c, i) => all('SELECT * FROM balls WHERE cycle=? AND innings=? ORDER BY seq', c, i);
const legal = b => b.filter(x => !x.extra).length;
const total = b => b.reduce((n, x) => n + x.runs, 0);
const outs = b => b.filter(x => x.wicket).length;
const nextInnings = (c, i) => i === 1 ? { cycle: c, innings: 2 } : { cycle: c + 1, innings: 1 };
function position() {
  const last = one('SELECT * FROM balls ORDER BY seq DESC LIMIT 1');
  if (!last) return { cycle: 1, innings: 1, over: 1 };
  const b = inningsBalls(last.cycle, last.innings);
  if (outs(b) >= 10 || legal(b) >= OVERS * 6) return { ...nextInnings(last.cycle, last.innings), over: 1 };
  return { cycle: last.cycle, innings: last.innings, over: Math.floor(legal(b) / 6) + 1 };
}
// first over that has not started yet
function openOver() {
  const p = position();
  if (!one('SELECT 1 FROM balls WHERE cycle=? AND innings=? AND over=?', p.cycle, p.innings, p.over)) return p;
  return p.over < OVERS ? { ...p, over: p.over + 1 } : { ...nextInnings(p.cycle, p.innings), over: 1 };
}
function score(c, i) {
  const b = inningsBalls(c, i), n = legal(b), runs = total(b);
  return { team: TEAMS[i - 1].name, runs, wickets: outs(b), overs: `${Math.floor(n / 6)}.${n % 6}`, runRate: n ? +(runs * 6 / n).toFixed(2) : 0 };
}

const clients = new Set();
const send = m => { const s = JSON.stringify(m); for (const ws of clients) if (ws.readyState === 1) ws.send(s); };

function bowl() {
  const { cycle, innings, over } = position();
  const prev = inningsBalls(cycle, innings), team = TEAMS[innings - 1];
  let striker = 0, other = 1, next = 2, n = 0;
  for (const x of prev) {
    if (x.wicket) striker = next++;
    else if (!x.extra && x.runs % 2) [striker, other] = [other, striker];
    if (!x.extra && ++n % 6 === 0) [striker, other] = [other, striker];
  }
  const r = Math.random();
  const extra = r < 0.05 ? 1 : 0, wicket = !extra && r > 0.94 ? 1 : 0;
  const runs = extra ? 1 : wicket ? 0 : [0, 0, 0, 1, 1, 1, 2, 3, 4, 4, 6][Math.floor(Math.random() * 11)];
  const b = { cycle, innings, over, ball: legal(prev.filter(x => x.over === over)) + 1, batter: team.bat[striker],
    bowler: TEAMS[2 - innings].bowl[(over - 1) % 3], runs, extra, wicket };
  b.commentary = `${b.bowler} to ${b.batter}: ${wicket ? 'OUT!' : extra ? 'wide' : runs + ' run(s)'}`;
  b.seq = Number(run('INSERT INTO balls(cycle,innings,over,ball,batter,bowler,runs,extra,wicket,commentary) VALUES(?,?,?,?,?,?,?,?,?,?)',
    cycle, innings, over, b.ball, b.batter, b.bowler, runs, extra, wicket, b.commentary).lastInsertRowid);
  send({ type: 'ball', ...b, score: score(cycle, innings) });

  const now = inningsBalls(cycle, innings);
  const thisOver = now.filter(x => x.over === over);
  if (legal(thisOver) >= 6 || outs(now) >= 10) {
    const t = total(thisOver), actual = t <= 5 ? 0 : t <= 10 ? 1 : 2;
    for (const p of all('SELECT rowid,bucket FROM preds WHERE cycle=? AND innings=? AND over=?', cycle, innings, over)) {
      const diff = actual - BUCKETS.indexOf(p.bucket);
      // 3 points when the result is the next bucket up or down
      run('UPDATE preds SET points=? WHERE rowid=?', diff === 0 ? 10 : Math.abs(diff) === 1 ? 3 : 0, p.rowid);
    }
  }
  // not awaited, so the feed never waits for the LLM
  if (clients.size) llm('Write one short cricket commentary line. Use only the given data. Add no statistics.', JSON.stringify(b)).then(text => {
    if (!text) return;
    run('UPDATE balls SET commentary=? WHERE seq=?', text, b.seq);
    send({ type: 'commentary', seq: b.seq, text });
  });
  return b;
}

// Ask: the LLM only picks the intent; numbers come from the database
const INTENTS = { score: /score/, top_scorer: /top.?scor|most runs/, top_wicket_taker: /wicket.?taker|most wickets/, run_rate: /run ?rate/, sixes: /six/, fours: /four/ };
async function ask(q) {
  const pick = await llm(`Classify the question about the current match. Reply with one word: ${Object.keys(INTENTS)} or unknown. Use unknown for predictions, other matches, or a particular player, over or team.`, q);
  const intent = pick ? pick.toLowerCase() : Object.keys(INTENTS).find(k => INTENTS[k].test(q.toLowerCase()));
  const p = position(), where = 'FROM balls WHERE cycle=?';
  if (intent === 'score' || intent === 'run_rate') {
    const s = score(p.cycle, p.innings);
    return intent === 'score' ? `${s.team}: ${s.runs}/${s.wickets} in ${s.overs} overs.` : `${s.team} run rate is ${s.runRate}.`;
  }
  if (intent === 'top_scorer' || intent === 'top_wicket_taker') {
    const bat = intent === 'top_scorer';
    const rows = all(bat ? `SELECT batter name, SUM(runs) n ${where} AND extra=0 GROUP BY batter ORDER BY n DESC`
      : `SELECT bowler name, SUM(wicket) n ${where} GROUP BY bowler ORDER BY n DESC`, p.cycle);
    if (!rows[0]?.n) return 'No data for that yet.';
    const names = rows.filter(r => r.n === rows[0].n).map(r => r.name).join(', ');
    return `${names}: ${rows[0].n} ${bat ? 'runs' : 'wickets'} in this match.`;
  }
  if (intent === 'sixes' || intent === 'fours') {
    const { n } = one(`SELECT COUNT(*) n ${where} AND extra=0 AND runs=?`, p.cycle, intent === 'sixes' ? 6 : 4);
    return `${n} ${intent} so far in this match.`;
  }
  return "I can't answer that from the match data.";
}

// API
const app = express();
app.use(express.json({ limit: '10kb' }), express.static('public'));
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const demo = (req, res, next) => req.params.id === 'demo' ? next() : bad(res, 'Match not found', 404);

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.post('/api/auth/signup', (req, res) => {
  const { email, password, name } = req.body || {};
  if (![email, password, name].every(x => typeof x === 'string' && x.trim()) || password.length < 6) return bad(res, 'Name, email and a password of 6+ characters are required');
  try {
    const id = Number(run('INSERT INTO users(email,name,pass,role) VALUES(?,?,?,?)', email.toLowerCase(), name, hash(password), 'fan').lastInsertRowid);
    res.status(201).json(session({ id, email: email.toLowerCase(), name, role: 'fan' }));
  } catch { bad(res, 'Email already registered', 409); }
});
app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  const u = one('SELECT * FROM users WHERE email=?', String(email).toLowerCase());
  if (!u || !same(hash(String(password), u.pass.split(':')[0]), u.pass)) return bad(res, 'Wrong email or password', 401);
  res.json(session(u));
});
app.get('/api/matches', (req, res) => {
  const p = position();
  res.json({ matches: [{ id: 'demo', teams: TEAMS.map(t => t.name), status: 'live', score: score(p.cycle, p.innings),
    openOver: openOver(), lastSeq: one('SELECT COALESCE(MAX(seq),0) s FROM balls').s }] });
});
app.get('/api/matches/:id/balls', demo, (req, res) => res.json({ balls: all('SELECT * FROM balls WHERE seq>? ORDER BY seq', Number(req.query.since) || 0) }));
app.post('/api/matches/:id/predictions', demo, auth, (req, res) => {
  const { innings, over, bucket } = req.body || {}, o = openOver();
  if (!BUCKETS.includes(bucket)) return bad(res, 'Bucket must be 0-5, 6-10 or 11+');
  if (innings !== o.innings || over !== o.over) return bad(res, `Locked. Open now: innings ${o.innings}, over ${o.over}`, 409);
  try { run('INSERT INTO preds(user_id,cycle,innings,over,bucket) VALUES(?,?,?,?,?)', req.user.id, o.cycle, innings, over, bucket); }
  catch { return bad(res, 'You already predicted this over', 409); }
  res.status(201).json({ ok: true });
});
app.get('/api/matches/:id/leaderboard', demo, (req, res) => res.json({ leaderboard:
  all('SELECT u.name, COALESCE(SUM(p.points),0) points FROM preds p JOIN users u ON u.id=p.user_id GROUP BY u.id ORDER BY points DESC LIMIT 20') }));
const hits = new Map();
app.post('/api/matches/:id/chat', demo, auth, async (req, res) => {
  const text = String(req.body?.text || '').trim().slice(0, 300), t = Date.now();
  if (!text) return bad(res, 'Message is empty');
  const recent = (hits.get(req.user.id) || []).filter(x => t - x < 10000);
  if (recent.length >= 5) return bad(res, 'Slow down: 5 messages per 10 seconds', 429);
  hits.set(req.user.id, [...recent, t]);
  const verdict = /\b(idiot|stupid|bastard|fuck\w*)\b/i.test(text) ? 'BLOCK'
    : await llm('You moderate a cricket fan chat (English, Tamil, Hindi, mixed). Reply only BLOCK for abuse, hate or threats, else ALLOW.', text);
  if (verdict?.toUpperCase().includes('BLOCK')) return bad(res, 'Message blocked by moderation', 422);
  run('INSERT INTO chat(name,text,at) VALUES(?,?,?)', req.user.name, text, t);
  send({ type: 'chat', name: req.user.name, text });
  res.status(201).json({ ok: true });
});
app.post('/api/matches/:id/ask', demo, auth, async (req, res) => res.json({ answer: await ask(String(req.body?.question || '').slice(0, 200)) }));
app.post('/api/matches/:id/simulate', demo, auth, (req, res) => req.user.role === 'admin' ? res.json({ ball: bowl() }) : bad(res, 'Admin only', 403));

const server = http.createServer(app);
new WebSocketServer({ server, path: '/ws' }).on('connection', (ws, req) => {
  const q = new URL(req.url, 'http://x').searchParams;
  if (q.get('matchId') !== 'demo') return ws.close(1008, 'Match not found');
  // Synchronous block: no ball can arrive between the replay and add()
  for (const b of all('SELECT * FROM balls WHERE seq>? ORDER BY seq', Number(q.get('since')) || 0))
    ws.send(JSON.stringify({ type: 'ball', ...b, score: score(b.cycle, b.innings) }));
  clients.add(ws);
  ws.on('close', () => clients.delete(ws));
  ws.on('error', () => clients.delete(ws));
});
setInterval(bowl, 2500);
server.listen(process.env.PORT || 3000, () => console.log('http://localhost:' + (process.env.PORT || 3000)));
