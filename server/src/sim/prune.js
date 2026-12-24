// Keeps the database small while the demo runs until 31 Jan.
// One ball every 2 s is ~43,000 balls a day. We keep the current match
// cycle plus the last KEEP cycles and delete older balls in batches.
import { pool } from '../db/pool.js';

export async function pruneOldCycles(matchId, keepCycles) {
  const { rows } = await pool.query('SELECT max(cycle) AS current FROM balls WHERE match_id = $1', [matchId]);
  const current = rows[0].current;
  if (current === null) return 0;
  const cutoff = current - keepCycles;
  if (cutoff <= 1) return 0;
  let total = 0;
  // Small batches so the delete never holds locks long enough to delay a ball.
  for (;;) {
    const { rowCount } = await pool.query(
      `DELETE FROM balls WHERE id IN (
         SELECT id FROM balls WHERE match_id = $1 AND cycle < $2 LIMIT 5000)`,
      [matchId, cutoff],
    );
    total += rowCount;
    if (rowCount < 5000) break;
  }
  await pool.query('DELETE FROM innings_summaries WHERE match_id = $1 AND cycle < $2', [matchId, cutoff]);
  return total;
}

export function schedulePrune({ matchId, keepCycles, everyMs = 60 * 60 * 1000 }) {
  const run = async () => {
    try {
      const n = await pruneOldCycles(matchId, keepCycles);
      if (n) console.log(`[prune] deleted ${n} old balls from "${matchId}"`);
    } catch (err) {
      console.error('[prune] failed', err.message);
    }
  };
  const first = setTimeout(run, 30_000); // shortly after boot, then hourly
  const timer = setInterval(run, everyMs);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
