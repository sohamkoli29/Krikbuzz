// Drives the always-live demo match: one ball every tickMs, forever.
// Order per tick: generate -> store with next seq -> publish. The publish
// happens right after the commit, so fans get the ball immediately and
// anything slow (AI commentary, day 24) runs afterwards, never in front of it.
import { initialState, nextBall } from './engine.js';

export function createSimulator({ matchId, tickMs, oversPerInnings, loadState, saveBall, publish, onEvents = () => {}, rng = Math.random }) {
  let state = null;
  let timer = null;
  let running = false;
  let busy = false;
  let currentTick = tickMs;
  let ballsBowled = 0;
  let lastError = null;

  async function init() {
    const row = await loadState(matchId);
    if (!row) throw new Error(`Match ${matchId} not found`);
    // Resume from the saved snapshot, or start cycle 1.
    state = row.sim_state ?? initialState({ teams: [row.team_a, row.team_b], oversPerInnings });
  }

  // Bowl exactly one ball. The in-memory state only advances after the DB
  // commit succeeds, so a failed write is simply retried next tick.
  async function bowl() {
    if (busy) return null;
    busy = true;
    try {
      const { ball, state: next } = nextBall(state, rng);
      const { ball: stored, events } = await saveBall(matchId, ball, next);
      state = next;
      ballsBowled += 1;
      lastError = null;
      publish(stored); // the ball goes out first, before anything else
      if (events.length) onEvents(events);
      return stored;
    } catch (err) {
      lastError = err.message;
      console.error('[sim] failed to bowl', err.message);
      return null;
    } finally {
      busy = false;
    }
  }

  function schedule(delay) {
    clearTimeout(timer);
    timer = setTimeout(loop, delay);
  }

  async function loop() {
    if (!running) return;
    const started = Date.now();
    await bowl();
    // Subtract the time spent so the gap between balls stays ~tickMs.
    if (running) schedule(Math.max(0, currentTick - (Date.now() - started)));
  }

  return {
    // Safe to call again after stop(): it reloads the latest saved state.
    async start() {
      await init();
      running = true;
      schedule(currentTick);
    },
    stop() {
      running = false;
      clearTimeout(timer);
    },
    pause() {
      running = false;
      clearTimeout(timer);
    },
    resume() {
      if (running) return;
      running = true;
      schedule(0);
    },
    setTickMs(ms) {
      currentTick = Math.min(Math.max(ms, 250), 3000);
      if (running) schedule(currentTick);
    },
    step: () => bowl(),
    status() {
      return {
        matchId,
        running,
        tickMs: currentTick,
        cycle: state?.cycle ?? null,
        innings: state?.innings ?? null,
        ballsBowledSinceBoot: ballsBowled,
        lastError,
      };
    },
  };
}
