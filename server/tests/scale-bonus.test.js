// G2 innings summary, wicket push alerts, and the Redis pieces of G1.
// The Redis tests run only when TEST_REDIS_URL is set:
//   TEST_REDIS_URL=redis://localhost:6379 npm test
import { EventEmitter } from 'node:events';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { initialState, nextBall, seededRng } from '../src/sim/engine.js';
import { inningsSummaryFacts } from '../src/summary/highlights.js';
import { createSummary } from '../src/summary/service.js';
import { createBudget } from '../src/llm/budget.js';
import { extractNumbers } from '../src/ask/guard.js';
import { createPush, isPushEndpoint, wicketPayload } from '../src/push/service.js';

const TEAMS = ['Mumbai Mavericks', 'Chennai Chargers'];
function simulate(n, seed = 11) {
  const rng = seededRng(seed);
  let state = initialState({ teams: TEAMS, oversPerInnings: 3 });
  const balls = [];
  for (let i = 0; i < n; i += 1) {
    const r = nextBall(state, rng);
    balls.push({ ...r.ball, seq: i + 1, matchId: 'demo' });
    state = r.state;
  }
  return balls;
}
const cycleOne = simulate(80).filter((b) => b.cycle === 1);
const data = { balls: cycleOne, oversPerInnings: 3, title: 'Mumbai Mavericks vs Chennai Chargers' };
const lastOf = (inn) => cycleOne.filter((b) => b.innings === inn).at(-1);
const budget = () => createBudget({ perMinute: { summary: 10 }, daily: 100 });

describe('G2 innings summary', () => {
  it('computes a headline and exactly 3 highlights from the balls', () => {
    const f = inningsSummaryFacts({ ...data, cycle: 1, innings: 1 });
    const last = lastOf(1);
    expect(f.headline).toContain(`${last.score.runs}/${last.score.wickets}`);
    expect(f.headline).toContain(`need ${last.score.runs + 1} to win`);
    expect(f.highlights).toHaveLength(3);
    // Every number in the highlights is in the facts text the guard uses.
    const allowed = new Set(extractNumbers(f.factsText));
    for (const h of f.highlights) for (const n of extractNumbers(h)) expect(allowed.has(n)).toBe(true);
  });

  it('second innings summary carries the result', () => {
    const f = inningsSummaryFacts({ ...data, cycle: 1, innings: 2 });
    expect(f.result.text).toMatch(/won by|tied/);
    expect(f.headline).toContain(f.result.text);
  });

  const evt = { type: 'innings', matchId: 'demo', cycle: 1, innings: 1, seq: lastOf(1).seq };
  const deps = (llm) => ({ llm, budget: budget(), loadBalls: async () => data, saveSummary: vi.fn(), publish: vi.fn(), log: { warn() {}, error() {} } });

  it('uses the AI headline only when it passes the grounding check', async () => {
    const f = inningsSummaryFacts({ ...data, cycle: 1, innings: 1 });
    const good = `${f.battingTeam} posted ${lastOf(1).score.runs} in a lively innings.`;
    const ok = await createSummary(deps({ enabled: true, complete: async () => good })).build(evt);
    expect(ok).toMatchObject({ type: 'summary', headline: good, source: 'ai', innings: 1 });
    expect(ok.highlights).toHaveLength(3);

    const lie = await createSummary(deps({ enabled: true, complete: async () => 'They made 999 runs thanks to Virat Kohli.' })).build(evt);
    expect(lie.source).toBe('rules');
    expect(lie.headline).toBe(f.headline);

    // The live bug: a cut-off reply of just the team name must not be used.
    const cut = await createSummary(deps({ enabled: true, complete: async () => f.battingTeam })).build(evt);
    expect(cut).toMatchObject({ source: 'rules', headline: f.headline });
  });

  it('works with no LLM key, and is stored then published', async () => {
    const d = deps({ enabled: false });
    createSummary(d).onInnings(evt);
    await vi.waitFor(() => expect(d.publish).toHaveBeenCalledTimes(1));
    expect(d.saveSummary).toHaveBeenCalledTimes(1);
    expect(d.publish.mock.calls[0][0]).toMatchObject({ type: 'summary', source: 'rules' });
  });
});

describe('wicket push alerts', () => {
  it('only accepts real browser push endpoints (no SSRF)', () => {
    expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true);
    expect(isPushEndpoint('https://web.push.apple.com/abc')).toBe(true);
    expect(isPushEndpoint('http://fcm.googleapis.com/x')).toBe(false);
    expect(isPushEndpoint('https://169.254.169.254/latest')).toBe(false);
    expect(isPushEndpoint('https://fcm.googleapis.com.evil.dev/x')).toBe(false);
  });

  it('sends a short alert on a wicket only, and drops gone subscriptions', async () => {
    const wicket = cycleOne.find((b) => b.wicket);
    const body = JSON.parse(wicketPayload(wicket));
    expect(body.title).toContain(wicket.wicket.playerOut);
    expect(body.body).toContain(`${wicket.score.runs}/${wicket.score.wickets}`);

    const subs = [{ endpoint: 'a' }, { endpoint: 'gone' }];
    const store = { list: async () => subs, remove: vi.fn() };
    const sender = {
      setVapidDetails: vi.fn(),
      sendNotification: vi.fn(async (sub, _p, opts) => {
        expect(opts).toMatchObject({ TTL: 60 });
        if (sub.endpoint === 'gone') throw Object.assign(new Error('gone'), { statusCode: 410 });
      }),
    };
    const push = createPush({ vapid: { publicKey: 'p', privateKey: 'k', subject: 'mailto:x@y.z' }, store, sender });
    expect(await push.sendAll('demo', 'x')).toBe(1);
    expect(store.remove).toHaveBeenCalledWith('gone');

    sender.sendNotification.mockClear();
    push.onBall(cycleOne.find((b) => !b.wicket));
    expect(sender.sendNotification).not.toHaveBeenCalled();
  });

  it('is off without VAPID keys', () => {
    expect(createPush({ vapid: {}, store: {} }).enabled).toBe(false);
  });
});

const redisUrl = process.env.TEST_REDIS_URL;
describe.skipIf(!redisUrl)('G1 with a real Redis', () => {
  let bridges;
  let buses;
  beforeAll(async () => {
    const { createBridge } = await import('../src/scale/bridge.js');
    buses = [new EventEmitter(), new EventEmitter()];
    // own channel, so a dev server on the same Redis doesn't mix in its balls
    const channel = `krikbuzz:test:${Date.now()}`;
    bridges = await Promise.all(buses.map((bus) => createBridge({ bus, redisUrl, channel })));
  });
  afterAll(async () => {
    await Promise.all(bridges.map((b) => b.close()));
  });

  it('an event published on instance A reaches instance B (and A), in order', async () => {
    const got = [[], []];
    buses.forEach((bus, i) => {
      bus.on('ball', (b) => got[i].push(b.seq));
      bus.on('event', (e) => got[i].push(e.type));
    });
    for (let s = 1; s <= 20; s += 1) bridges[0].publish({ type: 'ball', matchId: 'demo', seq: s });
    bridges[1].publish({ type: 'chat', matchId: 'demo', id: 1, text: 'hi' });
    const want = [...Array.from({ length: 20 }, (_, i) => i + 1), 'chat'];
    await vi.waitFor(() => {
      expect(got[0]).toEqual(want);
      expect(got[1]).toEqual(want);
    });
  });

  it('the chat limit is shared: 5 per 10 s across both instances together', async () => {
    const { createRedisRateLimiter } = await import('../src/scale/redisRateLimit.js');
    const key = `test-${Date.now()}`;
    const [a, b] = bridges.map((br) => createRedisRateLimiter({ redis: br.redis, limit: 5, windowMs: 10_000, prefix: 'rl:test' }));
    const results = await Promise.all([a, b, a, b, a, b, a].map((l) => l.check(key)));
    expect(results.filter((r) => r.allowed)).toHaveLength(5);
    const refused = results.find((r) => !r.allowed);
    expect(refused.retryAfterMs).toBeGreaterThan(0);
    expect(refused.retryAfterMs).toBeLessThanOrEqual(10_000);
  });
});
