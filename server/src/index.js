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

const DEMO_MATCH = 'demo';

async function main() {
  await migrate();
  await ensureAdmin(config.admin);

  const simulators = new Map();
  const app = createApp({ listMatches, matchExists, fetchBallsSince, simulators });
  const server = http.createServer(app);
  const hub = createHub({ server, path: '/ws', matchExists, fetchBallsSince, bus });

  if (config.sim.enabled) {
    const sim = createSimulator({
      matchId: DEMO_MATCH,
      tickMs: config.sim.tickMs,
      oversPerInnings: config.sim.oversPerInnings,
      loadState: loadSimState,
      saveBall: insertBall,
      publish: (ball) => bus.emit('ball', ball),
    });
    await sim.start();
    simulators.set(DEMO_MATCH, sim);
  }

  server.listen(config.port, () => {
    console.log(`[server] listening on http://localhost:${config.port}`);
  });

  // Graceful shutdown so the host can restart us cleanly.
  const shutdown = () => {
    console.log('[server] shutting down');
    for (const sim of simulators.values()) sim.stop();
    hub.close();
    server.close(() => pool.end().finally(() => process.exit(0)));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error('[server] failed to start', err);
  process.exit(1);
});
