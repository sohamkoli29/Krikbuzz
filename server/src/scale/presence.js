// How many fans are watching a match across ALL instances.
// Commentary only spends an LLM call while someone is watching. With two
// instances the simulator leader can't see the other instance's sockets, so
// every few seconds each instance writes its own count to Redis with a short
// expiry and reads the others' counts back. A crashed instance's count
// simply expires. total() is synchronous (it reads the last refresh), so the
// ball path never waits on Redis.
const EVERY_MS = 5_000;
const TTL_S = 15;

export function startPresence({ redis, instanceId, countLocal, matchIds }) {
  if (!redis) return { total: (m) => countLocal(m), stop: () => {} };
  const remote = new Map(); // matchId -> fans on the other instances

  async function refresh() {
    for (const m of matchIds) {
      await redis.set(`presence:${m}:${instanceId}`, String(countLocal(m)), { EX: TTL_S });
      const keys = [];
      for await (const batch of redis.scanIterator({ MATCH: `presence:${m}:*`, COUNT: 100 })) {
        keys.push(...(Array.isArray(batch) ? batch : [batch]));
      }
      const others = keys.filter((k) => !k.endsWith(`:${instanceId}`));
      const values = others.length ? await redis.mGet(others) : [];
      remote.set(m, values.reduce((s, v) => s + Number(v || 0), 0));
    }
  }
  const run = () => refresh().catch(() => {});
  run();
  const timer = setInterval(run, EVERY_MS);
  timer.unref();

  return {
    total: (m) => countLocal(m) + (remote.get(m) ?? 0),
    stop: () => clearInterval(timer),
  };
}
