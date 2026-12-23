// Entry point: one process serves the React app, /api/* and /ws on one port.
import http from 'node:http';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { ensureAdmin } from './auth/users.js';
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
import { moderate } from './chat/moderation.js';
import { recentMessages, saveMessage } from './chat/store.js';

const DEMO_MATCH = 'demo';

async function main() {
  await migrate();
  await ensureAdmin(config.admin);

  const simulators = new Map();
  const publish = (evt) => bus.emit('event', evt); // any non-ball WebSocket message
  const chatLimiter = createRateLimiter({ limit: 5, windowMs: 10_000 });
  const sweepTimer = setInterval(chatLimiter.sweep, 60_000);
  sweepTimer.unref();

  const app = createApp({
    listMatches,
    matchExists,
    fetchBallsSince,
    simulators,
    publish,
    predictions: { place: placePrediction, mine: myPredictions, leaderboard: getLeaderboard },
    chat: { rateLimiter: chatLimiter, moderate, save: saveMessage, recent: recentMessages },
  });
  const server = http.createServer(app);
  const hub = createHub({ server, path: '/ws', matchExists, fetchBallsSince, bus });

  let leader = null;
  let stopPrune = () => {};
  if (config.sim.enabled) {
    const sim = createSimulator({
      matchId: DEMO_MATCH,
      tickMs: config.sim.tickMs,
      oversPerInnings: config.sim.oversPerInnings,
      loadState: loadSimState,
      saveBall: insertBall,
      publish: (ball) => bus.emit('ball', ball),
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
