import { pool } from '../db/pool.js';
import { openOver } from '../predictions/rules.js';

const known = new Set();

// Cached: matches are created at boot, never deleted while running.
export async function matchExists(id) {
  if (known.has(id)) return true;
  const { rowCount } = await pool.query('SELECT 1 FROM matches WHERE id = $1', [id]);
  if (rowCount) known.add(id);
  return rowCount > 0;
}

export async function listMatches() {
  const { rows } = await pool.query(`
    SELECT m.id, m.title, m.team_a, m.team_b, m.last_seq, m.sim_state, b.cycle, b.innings, b.batting_team, b.score
    FROM matches m
    LEFT JOIN LATERAL (
      SELECT cycle, innings, batting_team, score FROM balls
      WHERE match_id = m.id ORDER BY seq DESC LIMIT 1
    ) b ON true
    ORDER BY m.created_at`);
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    teams: [r.team_a, r.team_b],
    status: 'live',
    lastSeq: r.last_seq,
    cycle: r.cycle,
    innings: r.innings,
    battingTeam: r.batting_team,
    score: r.score,
    oversPerInnings: r.sim_state?.oversPerInnings ?? null,
    // The over fans can predict right now ({ cycle, innings, over }), or null.
    predictionOpen: openOver(r.sim_state),
  }));
}

export async function loadSimState(id) {
  const { rows } = await pool.query('SELECT sim_state, team_a, team_b FROM matches WHERE id = $1', [id]);
  return rows[0] || null;
}

// The newest ball's seq (0 before the first ball). Used by the WebSocket hub
// to clamp a since= that is ahead of the match.
export async function currentSeq(id) {
  const { rows } = await pool.query('SELECT last_seq FROM matches WHERE id = $1', [id]);
  return Number(rows[0]?.last_seq ?? 0);
}
