// Entry point: one process serves the React app, /api/* and /ws on one port.
import http from 'node:http';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { ensureAdmin, ensureDemoFan } from './auth/users.js';
import { createApp } from './app.js';
import { createHub } from './ws/hub.js';
import { bus } from './events.js';
import { createSimulator } from './sim/simulator.js';
import { fetchBallsSince, insertBall } from './sim/ballStore.js';
import { currentSeq, listMatches, loadSimState, matchExists } from './sim/matches.js';
import { runAsLeader } from './sim/leaderLock.js';
import { schedulePrune } from './sim/prune.js';
import { getLeaderboard, myPredictions, placePrediction } from './predictions/store.js';
import { createRateLimiter } from './chat/rateLimit.js';
import { createModerator } from './chat/moderation.js';
import { recentMessages, saveMessage } from './chat/store.js';
import { createLlm } from './llm/client.js';
import { createBudget } from './llm/budget.js';
import { createCommentary } from './commentary/service.js';
import { createAsk } from './ask/service.js';
import { loadMatchForAsk, saveCommentary } from './sim/ballStore.js';
import { createBridge } from './scale/bridge.js';
import { createRedisRateLimiter } from './scale/redisRateLimit.js';
import { startPresence } from './scale/presence.js';
import { createSummary } from './summary/service.js';
import { loadCycleBalls, recentSummaries, saveSummary } from './summary/store.js';
import { createPush } from './push/service.js';
import { listSubscriptions, removeSubscription, saveSubscription } from './push/store.js';
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';

const DEMO_MATCH = 'demo';

async function main() {
  await migrate();
  await ensureAdmin(config.admin);
  const demoReady = await ensureDemoFan(config.demo, config.admin.email);

  const simulators = new Map();
  const instanceId = `${hostname()}-${process.pid}-${randomUUID().slice(0, 6)}`;

  // G1: every WebSocket message goes through the bridge. Without REDIS_URL
  // it is the in-process bus (one instance); with it, Redis pub/sub, so fans
  // on every instance get every ball, chat line and leaderboard.
  const bridge = await createBridge({ bus, redisUrl: config.redisUrl });
  const publish = bridge.publish;
  console.log(bridge.mode === 'redis' ? `[scale] redis on, instance ${instanceId}` : '[scale] single instance (no REDIS_URL)');

  // Rate limits: in Redis when there is one (shared by all instances), in
  // memory otherwise. The in-memory one is also the fallback if Redis fails.
  const limiter = (limit, windowMs, prefix) => {
    const local = createRateLimiter({ limit, windowMs });
    setInterval(local.sweep, 60_000).unref();
    return bridge.redis ? createRedisRateLimiter({ redis: bridge.redis, limit, windowMs, prefix, fallback: local }) : local;
  };
  const chatLimiter = limiter(5, 10_000, 'rl:chat');

  // ---- AI ----
  const llm = createLlm(config.llm);
  const budget = createBudget({
    perMinute: { commentary: config.llm.commentaryPerMinute, moderation: 20, ask: 10, summary: 4 },
    daily: config.llm.dailyLimit,
    // Commentary may use at most 40% of the day's calls and summaries stop at
    // 30% left, so Ask and moderation (which a fan is waiting on) keep the rest.
    dailyReserve: { commentary: Math.floor(config.llm.dailyLimit * 0.6), summary: Math.floor(config.llm.dailyLimit * 0.3), moderation: 50 },
  });
  console.log(llm.enabled ? `[ai] on: ${config.llm.model}` : '[ai] off (no LLM_API_KEY): templates, blocklist and rule answers');
  const moderate = createModerator({ llm, budget });
  const ask = createAsk({
    llm,
    budget,
    loadMatch: async (matchId) => {
      const data = await loadMatchForAsk(matchId);
      return data && { ...data, leaderboard: await getLeaderboard(matchId, 3) };
    },
  });
  // Generous per IP (their test client may ask many times); the LLM budget is separate.
  const askLimiter = limiter(30, 60_000, 'rl:ask');

  // Bonus: wicket push alerts (only when VAPID keys are set).
  const push = createPush({
    vapid: config.vapid,
    store: { list: listSubscriptions, remove: removeSubscription },
  });
  console.log(push.enabled ? '[push] wicket alerts on' : '[push] off (no VAPID keys)');

  const app = createApp({
    listMatches,
    matchExists,
    fetchBallsSince,
    simulators,
    publish,
    predictions: { place: placePrediction, mine: myPredictions, leaderboard: getLeaderboard },
    chat: { rateLimiter: chatLimiter, moderate, save: saveMessage, recent: recentMessages },
    ask,
    askLimiter,
    demo: demoReady ? { email: config.demo.email, password: config.demo.password } : null,
    summaries: { recent: recentSummaries },
    push: {
      push,
      store: { save: saveSubscription, remove: removeSubscription },
      limiter: limiter(10, 60_000, 'rl:push'),
      matchExists,
    },
  });
  const server = http.createServer(app);
  const hub = createHub({ server, path: '/ws', matchExists, fetchBallsSince, currentSeq, bus });

  // Commentary runs off the ball's path: it hears about a ball only after the
  // ball was published, and uses the LLM only while someone is watching.
  const commentary = createCommentary({
    llm,
    budget,
    // AI lines only while at least one fan, on any instance, has the
    // "AI commentary" switch on (it is off by default).
    hasListeners: (matchId) => presence.total(`${matchId}:ai`) > 0,
    saveCommentary,
    publish,
  });
  // Fans watching across all instances (just this one without Redis).
  // "demo:ai" counts only the fans who switched AI commentary on.
  const presence = startPresence({
    redis: bridge.redis,
    instanceId,
    countLocal: (m) => (m.endsWith(':ai') ? hub.aiCount(m.slice(0, -3)) : hub.clientCount(m)),
    matchIds: [DEMO_MATCH, `${DEMO_MATCH}:ai`],
  });

  // G2: when an innings ends, summarise it (off the ball path).
  const summary = createSummary({ llm, budget, loadBalls: loadCycleBalls, saveSummary, publish });

  let leader = null;
  let stopPrune = () => {};
  if (config.sim.enabled) {
    const sim = createSimulator({
      matchId: DEMO_MATCH,
      tickMs: config.sim.tickMs,
      oversPerInnings: config.sim.oversPerInnings,
      loadState: loadSimState,
      saveBall: insertBall,
      publish: (ball) => {
        publish(ball); // fans on every instance get the ball now...
        commentary.onBall(ball); // ...and its commentary line a moment later
        push.onBall(ball); // wicket alerts, fire-and-forget
      },
      // Over results / innings ends from the ball's transaction. After an over
      // is scored, push the fresh leaderboard to every fan of the match.
      onEvents: (events) => {
        for (const evt of events) {
          publish(evt);
          if (evt.type === 'innings') summary.onInnings(evt);
        }
        if (events.some((e) => e.type === 'over')) {
          getLeaderboard(DEMO_MATCH, 10)
            .then((leaderboard) => publish({ type: 'leaderboard', matchId: DEMO_MATCH, leaderboard }))
            .catch((err) => console.error('[board] push failed', err.message));
        }
      },
    });
    // Only the process holding the lock bowls. During a rolling deploy the
    // new copy waits here until the old copy shuts down and frees the lock,
    // then start() reloads the saved state, so the match carries on seamlessly.
    leader = runAsLeader({
      name: `sim:${DEMO_MATCH}`,
      onAcquire: async () => {
        await sim.start();
        simulators.set(DEMO_MATCH, sim);
      },
      onLose: () => {
        sim.stop();
        simulators.delete(DEMO_MATCH);
      },
    });
    stopPrune = schedulePrune({ matchId: DEMO_MATCH, keepCycles: config.sim.keepCycles });
  }

  server.listen(config.port, () => {
    console.log(`[server] listening on http://localhost:${config.port}`);
  });

  // Graceful shutdown so the host can restart us cleanly.
  const shutdown = () => {
    console.log('[server] shutting down');
    for (const sim of simulators.values()) sim.stop();
    stopPrune();
    presence.stop();
    hub.close();
    server.close(async () => {
      await leader?.stop(); // free the lock so the next instance takes over at once
      await bridge.close();
      await pool.end().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error('[server] failed to start', err);
  process.exit(1);
});
