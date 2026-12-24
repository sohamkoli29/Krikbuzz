// The same sliding-window rate limit as chat/rateLimit.js, kept in Redis so
// the limit holds across every instance (a fan can't get 5 messages on A
// and 5 more on B in the same 10 s).
//
// One sorted set per key: member and score = the message's timestamp.
// The Lua script runs atomically inside Redis:
//   1. drop entries older than the window,
//   2. if `limit` are left, refuse and return the oldest timestamp,
//   3. otherwise add this one and set the key to expire after the window.
// Atomic matters: two instances checking the same fan at the same moment
// can't both see "4 used" and both let a 5th and 6th through.
import { randomUUID } from 'node:crypto';

const SCRIPT = `
local key, now, window, limit, member = KEYS[1], tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3]), ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  return {0, tonumber(oldest[2])}
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, limit - count - 1}
`;

export function createRedisRateLimiter({ redis, limit, windowMs, prefix = 'rl', now = Date.now, fallback }) {
  async function check(key) {
    const t = now();
    try {
      const [ok, value] = await redis.eval(SCRIPT, {
        keys: [`${prefix}:${key}`],
        arguments: [String(t), String(windowMs), String(limit), // unique member: two instances can hit the same key in the same ms
        `${t}-${randomUUID()}`],
      });
      if (ok === 1) return { allowed: true, remaining: Number(value) };
      return { allowed: false, retryAfterMs: Math.max(1, windowMs - (t - Number(value))) };
    } catch (err) {
      // Redis down: fall back to this instance's in-memory limiter rather
      // than letting chat fail or letting everything through.
      return fallback ? fallback.check(key) : { allowed: true, remaining: 0 };
    }
  }
  return { check, sweep: () => fallback?.sweep(), peek: () => limit };
}
