// Sliding-window rate limit: at most `limit` messages in any `windowMs` span.
//
// For each user we keep the timestamps of their recent messages. On a new
// message we drop timestamps older than the window; if `limit` are still
// left, the message is refused and we say how long until the oldest expires.
// Unlike a fixed window (reset every 10 s), there is no burst at the edge:
// 5 at 9.9 s and 5 more at 10.1 s is refused.
//
// In memory, so it is per server process. With REDIS_URL set, scale/redisRateLimit.js
// is used instead, so the limit holds across instances.
export function createRateLimiter({ limit, windowMs, now = Date.now }) {
  const hits = new Map(); // key -> timestamps, oldest first

  function check(key) {
    const t = now();
    const list = (hits.get(key) ?? []).filter((ts) => t - ts < windowMs);
    if (list.length >= limit) {
      hits.set(key, list);
      return { allowed: false, retryAfterMs: windowMs - (t - list[0]) };
    }
    list.push(t);
    hits.set(key, list);
    return { allowed: true, remaining: limit - list.length };
  }

  // How many more would be allowed right now, without using one up.
  function peek(key) {
    const t = now();
    const list = (hits.get(key) ?? []).filter((ts) => t - ts < windowMs);
    return limit - list.length;
  }

  // Forget users who have been quiet for a whole window (keeps memory flat).
  function sweep() {
    const t = now();
    for (const [key, list] of hits) {
      if (!list.length || t - list[list.length - 1] >= windowMs) hits.delete(key);
    }
  }

  return { check, peek, sweep, size: () => hits.size };
}
