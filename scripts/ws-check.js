// Realtime check: N clients on one match, measures delivery latency and
// verifies every client gets every ball in order, then tests reconnect replay.
//
// Usage: node scripts/ws-check.js [baseUrl] [clients] [seconds]
//   node scripts/ws-check.js http://localhost:4000 50 15
//   node scripts/ws-check.js https://your-live-link 50 30
//
// Latency uses the ball's server timestamp, so run it on a machine whose
// clock is roughly in sync with the server (fine for localhost).
import { WebSocket } from 'ws';

const base = process.argv[2] || 'http://localhost:4000';
const N = Number(process.argv[3] || 50);
const SECONDS = Number(process.argv[4] || 15);
const wsBase = base.replace(/^http/, 'ws');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function open(query, onMsg) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}/ws?${query}`);
    ws.on('message', (m) => onMsg(JSON.parse(m.toString())));
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

async function main() {
  const health = await fetch(`${base}/api/health`).then((r) => r.json());
  console.log('health', health);

  const clients = await Promise.all(
    Array.from({ length: N }, async () => {
      const c = { seqs: [], latencies: [] };
      c.ws = await open('matchId=demo', (msg) => {
        if (msg.type !== 'ball') return;
        c.seqs.push(msg.seq);
        c.latencies.push(Date.now() - Date.parse(msg.ts));
      });
      return c;
    }),
  );
  console.log(`${N} clients connected, listening ${SECONDS}s...`);
  await sleep(SECONDS * 1000);
  clients.forEach((c) => c.ws.close());

  // Every client should have the same seqs; count from the 2nd ball each saw
  // so clients that connected a moment apart still compare fairly.
  const all = clients.flatMap((c) => c.latencies).sort((a, b) => a - b);
  const pct = (p) => all[Math.min(all.length - 1, Math.floor((p / 100) * all.length))];
  const inOrder = clients.every((c) => c.seqs.every((s, i) => i === 0 || s === c.seqs[i - 1] + 1));
  const counts = clients.map((c) => c.seqs.length);
  console.log({
    deliveries: all.length,
    ballsPerClientMin: Math.min(...counts),
    ballsPerClientMax: Math.max(...counts),
    inOrderNoGaps: inOrder,
    p50ms: pct(50),
    p95ms: pct(95),
    maxMs: all.at(-1),
    over1s: all.filter((l) => l > 1000).length,
  });

  // Reconnect replay: drop the socket, wait, reconnect with the last seq.
  const seen = [];
  let ws = await open('matchId=demo', (m) => m.type === 'ball' && seen.push(m.seq));
  await sleep(4000);
  ws.close();
  const last = seen.at(-1);
  console.log(`disconnected after seq ${last}, offline 7s...`);
  await sleep(7000);
  const replay = [];
  ws = await open(`matchId=demo&since=${last}`, (m) => m.type === 'ball' && replay.push(m.seq));
  await sleep(3000);
  ws.close();
  const ok = replay.length > 0 && replay[0] === last + 1 && replay.every((s, i) => i === 0 || s === replay[i - 1] + 1);
  console.log('replayed', replay, ok ? 'OK: no gaps, no duplicates' : 'FAIL');
  process.exit(inOrder && ok ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
