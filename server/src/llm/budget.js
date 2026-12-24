// Keeps LLM use inside the provider's free tier. Two limits must both allow a call:
//  - a per-feature limit per minute (commentary, moderation, ask), and
//  - one shared daily cap across all features.
// A feature can be told to keep a reserve of the daily cap for the others,
// so commentary (nice to have) can never use up what Ask (asked for) needs.
import { createRateLimiter } from '../chat/rateLimit.js';

export function createBudget({ perMinute, daily, dailyReserve = {}, now = Date.now }) {
  const minute = Object.fromEntries(
    Object.entries(perMinute).map(([feature, limit]) => [feature, createRateLimiter({ limit, windowMs: 60_000, now })]),
  );
  const day = createRateLimiter({ limit: daily, windowMs: 24 * 60 * 60 * 1000, now });

  return {
    // Take one call for `feature`, or return false. `keep` = minute slots to leave free.
    take(feature, { keep = 0 } = {}) {
      const m = minute[feature];
      if (!m || m.peek(feature) <= keep) return false;
      if (day.peek('llm') <= (dailyReserve[feature] ?? 0)) return false;
      m.check(feature);
      day.check('llm');
      return true;
    },
    status() {
      return {
        dailyRemaining: day.peek('llm'),
        perMinuteRemaining: Object.fromEntries(Object.entries(minute).map(([f, m]) => [f, m.peek(f)])),
      };
    },
  };
}
