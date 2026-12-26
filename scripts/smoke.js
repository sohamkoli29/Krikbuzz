// Contract smoke test against any running copy (local or the live link).
// Checks the exact paths, fields and status codes their automated tests use.
//
// Usage: node scripts/smoke.js <baseUrl>
//   node scripts/smoke.js http://localhost:4000
//   node scripts/smoke.js https://your-app.up.railway.app
// Optional admin check: set SMOKE_ADMIN_EMAIL and SMOKE_ADMIN_PASSWORD.
import { WebSocket } from 'ws';

const base = (process.argv[2] || 'http://localhost:4000').replace(/\/$/, '');
let failures = 0;

function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures += 1;
}

async function http(method, path, { body, token } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, json, text };
}

function firstBalls(query, count, timeoutMs) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?${query}`);
    const got = [];
    const done = () => {
      ws.terminate();
      resolve(got);
    };
    const timer = setTimeout(done, timeoutMs);
    ws.on('message', (m) => {
      const msg = JSON.parse(m.toString());
      if (msg.type !== 'ball') return;
      got.push(msg);
      if (got.length >= count) {
        clearTimeout(timer);
        done();
      }
    });
    ws.on('error', () => {
      clearTimeout(timer);
      done();
    });
  });
}

async function main() {
  console.log(`Smoke test: ${base}\n`);

  const health = await http('GET', '/api/health');
  check('GET /api/health -> { status: "ok" }', health.status === 200 && health.json?.status === 'ok');

  const email = `smoke+${Date.now()}@example.com`;
  const signup = await http('POST', '/api/auth/signup', { body: { email, password: 'smoke-pass-1', name: 'Smoke' } });
  check('POST /api/auth/signup -> token + user', [200, 201].includes(signup.status) && !!signup.json?.token && !!signup.json?.user, `HTTP ${signup.status}`);
  check('signup always creates a fan', signup.json?.user?.role === 'fan');

  const login = await http('POST', '/api/auth/login', { body: { email, password: 'smoke-pass-1' } });
  check('POST /api/auth/login -> token + user', login.status === 200 && !!login.json?.token);
  const bad = await http('POST', '/api/auth/login', { body: { email, password: 'wrong-pass' } });
  check('wrong password -> 401', bad.status === 401);
  const token = login.json?.token;

  const matches = await http('GET', '/api/matches');
  const demo = Array.isArray(matches.json) ? matches.json.find((m) => m.id === 'demo') : null;
  check('GET /api/matches lists "demo"', !!demo);

  const since = Math.max(0, (demo?.lastSeq ?? 0) - 3);
  const balls = await http('GET', `/api/matches/demo/balls?since=${since}`);
  const list = balls.json?.balls;
  check('GET balls?since -> { balls: [...] }', Array.isArray(list));
  check('balls are after since, in order, type "ball", integer seq',
    Array.isArray(list) && list.length > 0 && list.every((b, i) => b.type === 'ball' && Number.isInteger(b.seq) && b.seq > since && (i === 0 || b.seq === list[i - 1].seq + 1)));

  const live = await firstBalls('matchId=demo', 2, 8000);
  check('WS live: 2 balls within 8 s', live.length === 2, `${live.length} received`);
  if (live.length === 2) {
    check('WS balls 3 s apart or less', Date.parse(live[1].ts) - Date.parse(live[0].ts) <= 3000);
  }

  const replaySince = Math.max(0, (live.at(-1)?.seq ?? demo?.lastSeq ?? 5) - 5);
  const replay = await firstBalls(`matchId=demo&since=${replaySince}`, 5, 5000);
  check('WS since=N replays N+1.. in order', replay.length === 5 && replay.every((b, i) => b.seq === replaySince + 1 + i), replay.map((b) => b.seq).join(','));

  const fanSim = await http('POST', '/api/matches/demo/simulate', { token });
  check('POST simulate as fan -> 403', fanSim.status === 403);
  const anonSim = await http('POST', '/api/matches/demo/simulate');
  check('POST simulate without token -> 401', anonSim.status === 401);

  // Predictions: the open over is announced in GET /api/matches.
  const fresh = await http('GET', '/api/matches');
  const open = fresh.json?.find?.((m) => m.id === 'demo')?.predictionOpen;
  if (open) {
    const body = { innings: open.innings, over: open.over, bucket: '6-10' };
    const p1 = await http('POST', '/api/matches/demo/predictions', { token, body });
    // It can be locked if the over started in the meantime; both are valid outcomes.
    check('POST predictions for the open over -> 201 (or 409 LOCKED if the over just started)',
      p1.status === 201 || (p1.status === 409 && p1.json?.code === 'LOCKED'), `HTTP ${p1.status}`);
    if (p1.status === 201) {
      const p2 = await http('POST', '/api/matches/demo/predictions', { token, body });
      check('second prediction for the same over -> 409', p2.status === 409, p2.json?.code);
    }
    const bad = await http('POST', '/api/matches/demo/predictions', { token, body: { ...body, bucket: '7-9' } });
    check('invalid bucket -> 400', bad.status === 400);
  } else {
    check('GET /api/matches has predictionOpen', false);
  }
  const board = await http('GET', '/api/matches/demo/leaderboard');
  check('GET leaderboard -> 200 list', board.status === 200 && Array.isArray(board.json));

  // Chat: 201, 422 for abuse, 429 within 5 per 10 s.
  const c1 = await http('POST', '/api/matches/demo/chat', { token, body: { text: 'Smoke test: what a shot!' } });
  check('POST chat -> 201', c1.status === 201, `HTTP ${c1.status}`);
  const c2 = await http('POST', '/api/matches/demo/chat', { token, body: { text: 'you bastard' } });
  check('abusive chat -> 422', c2.status === 422, `HTTP ${c2.status}`);
  const codes = [];
  for (let n = 0; n < 5; n += 1) {
    codes.push((await http('POST', '/api/matches/demo/chat', { token, body: { text: `burst ${n}` } })).status);
  }
  check('6th+ message within 10 s -> 429', codes.includes(429), codes.join(','));

  // Ask the match: { answer }, grounded, refuses what the data can't answer.
  const ask = await http('POST', '/api/matches/demo/ask', { body: { question: 'Who is the top scorer?' } });
  check('POST ask -> { answer }', ask.status === 200 && typeof ask.json?.answer === 'string' && ask.json.answer.length > 0, ask.json?.answer);
  const refuse = await http('POST', '/api/matches/demo/ask', { body: { question: 'What will the weather be tomorrow?' } });
  check('ask refuses what the data cannot answer', refuse.status === 200 && /only answer|doesn't cover|can't|cannot/i.test(refuse.json?.answer ?? ''), refuse.json?.answer);

  if (process.env.SMOKE_ADMIN_EMAIL) {
    const admin = await http('POST', '/api/auth/login', {
      body: { email: process.env.SMOKE_ADMIN_EMAIL, password: process.env.SMOKE_ADMIN_PASSWORD },
    });
    const sim = await http('POST', '/api/matches/demo/simulate', { token: admin.json?.token, body: { action: 'step' } });
    check('POST simulate as admin -> 200', sim.status === 200, `HTTP ${sim.status}`);
  }

  const sums = await http('GET', '/api/matches/demo/summaries');
  check('GET summaries -> { summaries: [...] } (G2)', sums.status === 200 && Array.isArray(sums.json?.summaries));
  const key = await http('GET', '/api/push/key');
  check('GET /api/push/key -> publicKey, or 404 when push is off', (key.status === 200 && !!key.json?.publicKey) || key.status === 404, `HTTP ${key.status}`);
  const badSub = await http('POST', '/api/push/subscribe', { body: { matchId: 'demo', subscription: { endpoint: 'https://169.254.169.254/x', keys: { p256dh: 'a', auth: 'b' } } } });
  check('push refuses a non push-service endpoint', [400, 404].includes(badSub.status), `HTTP ${badSub.status}`);

  const page = await http('GET', '/');
  check('GET / serves the React app (single origin)', page.status === 200 && page.text.includes('<div id="root">'));
  const manifest = await http('GET', '/manifest.webmanifest');
  const sw = await http('GET', '/sw.js');
  check('PWA: manifest and service worker are served', manifest.status === 200 && sw.status === 200 && sw.text.includes('addEventListener'), `manifest ${manifest.status}, sw ${sw.status}`);

  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
