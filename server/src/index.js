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
import { listMatches, loadSimState, matchExists } from './sim/matches.js';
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

const DEMO_MATCH = 'demo';

async function main() {
  await migrate();
  await ensureAdmin(config.admin);
  const demoReady = await ensureDemoFan(config.demo, config.admin.email);

  const simulators = new Map();
  const publish = (evt) => bus.emit('event', evt); // any non-ball WebSocket message
  const chatLimiter = createRateLimiter({ limit: 5, windowMs: 10_000 });
  const sweepTimer = setInterval(chatLimiter.sweep, 60_000);
  sweepTimer.unref();

  // ---- AI ----
  const llm = createLlm(config.llm);
  const budget = createBudget({
    perMinute: { commentary: config.llm.commentaryPerMinute, moderation: 20, ask: 10 },
    daily: config.llm.dailyLimit,
    // Commentary stops using the LLM when the day's budget gets low, so Ask
    // and moderation (which a fan is waiting on) always have calls left.
    dailyReserve: { commentary: Math.floor(config.llm.dailyLimit * 0.3), moderation: 50 },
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
  const askLimiter = createRateLimiter({ limit: 30, windowMs: 60_000 });
  setInterval(askLimiter.sweep, 60_000).unref();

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
  });
  const server = http.createServer(app);
  const hub = createHub({ server, path: '/ws', matchExists, fetchBallsSince, bus });

  // Commentary runs off the ball's path: it hears about a ball only after the
  // ball was published, and uses the LLM only while someone is watching.
  const commentary = createCommentary({
    llm,
    budget,
    hasListeners: (matchId) => hub.clientCount(matchId) > 0,
    saveCommentary,
    publish,
  });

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
        bus.emit('ball', ball); // fans get the ball now...
        commentary.onBall(ball); // ...and its commentary line a moment later
      },
      // Over results / innings ends from the ball's transaction. After an over
      // is scored, push the fresh leaderboard to every fan of the match.
      onEvents: (events) => {
        for (const evt of events) publish(evt);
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
    hub.close();
    server.close(async () => {
      await leader?.stop(); // free the lock so the next instance takes over at once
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
