import { pool } from '../db/pool.js';
import { rowToBall } from '../sim/ballStore.js';

export async function saveSummary(s) {
  await pool.query(
    `INSERT INTO innings_summaries (match_id, cycle, innings, data) VALUES ($1, $2, $3, $4)
     ON CONFLICT (match_id, cycle, innings) DO UPDATE SET data = EXCLUDED.data`,
    [s.matchId, s.cycle, s.innings, s],
  );
}

export async function recentSummaries(matchId, limit = 2) {
  const { rows } = await pool.query(
    `SELECT data FROM innings_summaries WHERE match_id = $1 ORDER BY cycle DESC, innings DESC LIMIT $2`,
    [matchId, limit],
  );
  return rows.map((r) => r.data);
}

// All balls of one match cycle (the summary must not read the next cycle,
// which can start a tick after the final innings ends).
export async function loadCycleBalls(matchId, cycle) {
  const { rows: m } = await pool.query('SELECT title, sim_state FROM matches WHERE id = $1', [matchId]);
  if (!m.length) return null;
  const { rows } = await pool.query('SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq', [matchId, cycle]);
  return { title: m[0].title, oversPerInnings: m[0].sim_state?.oversPerInnings ?? 3, balls: rows.map(rowToBall) };
}
