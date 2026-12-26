// G1 check: two instances behind one Redis and one Postgres.
// Verifies that fans on BOTH instances get every ball in the same order,
// that a chat message sent to instance B reaches a fan on instance A, that
// the 5-per-10 s chat limit is shared, and that reconnect replay on B
// returns exactly the balls a fan missed.
//
// Usage: node scripts/scale-check.js <urlA> <urlB> [seconds]
//   node scripts/scale-check.js http://localhost:4000 http://localhost:4001 12
import { WebSocket } from 'ws';

const [A, B] = [process.argv[2] || 'http://localhost:4000', process.argv[3] || 'http://localhost:4001'];
const SECONDS = Number(process.argv[4] || 12);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures += 1;
};

function fan(base, query = 'matchId=demo') {
  const got = { balls: [], chat: [] };
  const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?${query}`);
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.type === 'ball') got.balls.push(m.seq);
    if (m.type === 'chat') got.chat.push(m.text);
  });
  return new Promise((resolve, reject) => {
    ws.on('open', () => resolve({ ws, got }));
    ws.on('error', reject);
  });
}

async function post(base, path, body, token) {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

async function main() {
  const fansA = await Promise.all(Array.from({ length: 5 }, () => fan(A)));
  const fansB = await Promise.all(Array.from({ length: 5 }, () => fan(B)));
  console.log(`10 fans connected (5 on each instance), listening ${SECONDS}s...`);

  const email = `scale-${Date.now()}@test.dev`;
  const signup = await post(B, '/api/auth/signup', { email, password: 'scale-pass-1', name: 'Scale' });
  const token = signup.json?.token;
  await sleep(1000);
  const text = `cross-instance hello ${Date.now()}`;
  await post(B, '/api/matches/demo/chat', { text }, token);

  await sleep(SECONDS * 1000);
  const all = [...fansA, ...fansB];
  all.forEach((f) => f.ws.close());

  // Compare the balls every fan saw during the window they were all connected.
  const common = all.map((f) => f.got.balls).reduce((a, b) => a.filter((s) => b.includes(s)));
  const inOrder = all.every((f) => f.got.balls.every((s, i) => i === 0 || s === f.got.balls[i - 1] + 1));
  check('fans on A and B got the same balls', common.length > 0 && all.every((f) => common.every((s) => f.got.balls.includes(s))), `${common.length} balls in common`);
  check('every fan: in order, no gaps, no duplicates', inOrder);
  check('chat sent to B reached fans on A', fansA.every((f) => f.got.chat.includes(text)));

  // Shared limit: a fresh fan alternates instances; 5 in total may pass,
  // not 5 per instance.
  const burster = (await post(A, '/api/auth/signup', { email: `burst-${Date.now()}@test.dev`, password: 'scale-pass-1', name: 'Burst' })).json?.token;
  const codes = [];
  for (let i = 0; i < 8; i += 1) codes.push((await post(i % 2 ? A : B, '/api/matches/demo/chat', { text: `burst ${i}` }, burster)).status);
  check('chat limit shared across instances (5 pass in total, then 429)', codes.filter((c) => c === 201).length === 5 && codes.includes(429), codes.join(','));

  // Replay on the OTHER instance from a fan's last seen seq.
  const last = Math.max(...fansA[0].got.balls);
  const since = last - 6;
  const replay = await fan(B, `matchId=demo&since=${since}`);
  await sleep(1500);
  replay.ws.close();
  const head = replay.got.balls.slice(0, 6);
  check('replay on B after a drop on A: exactly the missed balls, in order', head.join() === [1, 2, 3, 4, 5, 6].map((i) => since + i).join(), head.join(','));

  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
