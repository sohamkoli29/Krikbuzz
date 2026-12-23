import { pool, withTransaction } from '../db/pool.js';
import { BUCKETS, adjacentBuckets, bucketFor, openOver } from './rules.js';

export class PredictionError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

// Place one prediction. Locking happens here, on the server, inside a transaction:
//
// SELECT ... FOR SHARE takes a shared lock on the match row. Storing a ball
// does UPDATE matches (an exclusive row lock), so the two can't overlap:
//  - if the prediction gets the lock first, the ball waits until it commits
//    (the prediction really was made before the over started), or
//  - if the ball got there first, the prediction waits, then reads the NEW
//    sim_state, sees the over has started, and is rejected.
// Many predictions can hold FOR SHARE at once, so fans don't block each other.
export async function placePrediction({ matchId, userId, innings, over, bucket }) {
  return withTransaction(async (db) => {
    const { rows } = await db.query('SELECT sim_state FROM matches WHERE id = $1 FOR SHARE', [matchId]);
    const open = openOver(rows[0]?.sim_state);
    if (!open) throw new PredictionError(409, 'NOT_STARTED', 'The match has not started yet');
    if (open.innings !== innings || open.over !== over) {
      throw new PredictionError(409, 'LOCKED', 'Predictions are only open for the next over', {
        open: { innings: open.innings, over: open.over },
      });
    }
    // One per fan per over: the UNIQUE constraint decides, so two requests
    // sent at the same moment can't both get in.
    const ins = await db.query(
      `INSERT INTO predictions (match_id, user_id, cycle, innings, over, bucket)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, match_id, cycle, innings, over) DO NOTHING
       RETURNING id, cycle, innings, over, bucket, status, created_at`,
      [matchId, userId, open.cycle, innings, over, bucket],
    );
    if (!ins.rowCount) throw new PredictionError(409, 'DUPLICATE', 'You already predicted this over');
    const p = ins.rows[0];
    return { id: Number(p.id), cycle: p.cycle, innings: p.innings, over: p.over, bucket: p.bucket, status: p.status, createdAt: p.created_at.toISOString() };
  });
}

// Called INSIDE the ball's transaction (sim/ballStore.js), so scoring happens
// exactly once and only if the ball itself was stored.
export async function scoreOver(db, { matchId, cycle, innings, over }) {
  const { rows } = await db.query(
    `SELECT COALESCE(SUM(runs_bat + extras_runs), 0)::int AS runs FROM balls
     WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over = $4`,
    [matchId, cycle, innings, over],
  );
  const runs = rows[0].runs;
  const bucket = bucketFor(runs);
  const res = await db.query(
    `UPDATE predictions
     SET status = 'scored', actual_runs = $5, scored_at = now(),
         points = CASE WHEN bucket = $6 THEN 10 WHEN bucket = ANY($7::text[]) THEN 3 ELSE 0 END
     WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over = $4 AND status = 'open'`,
    [matchId, cycle, innings, over, runs, bucket, adjacentBuckets(bucket)],
  );
  return { runs, bucket, scored: res.rowCount };
}

// The innings ended early (all out or target reached): later overs of it will
// never be bowled, so their predictions are void (no points, not wrong).
export async function voidRestOfInnings(db, { matchId, cycle, innings }) {
  const res = await db.query(
    `UPDATE predictions SET status = 'void', scored_at = now()
     WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND status = 'open'`,
    [matchId, cycle, innings],
  );
  return res.rowCount;
}

// Total points per fan for this match, across every looped cycle.
export async function getLeaderboard(matchId, limit = 50) {
  const { rows } = await pool.query(
    `SELECT u.id AS user_id, u.name,
            COALESCE(SUM(p.points), 0)::int AS points,
            COUNT(*) FILTER (WHERE p.status = 'scored')::int AS predictions,
            COUNT(*) FILTER (WHERE p.points = 10)::int AS exact
     FROM predictions p JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
     GROUP BY u.id, u.name
     ORDER BY points DESC, exact DESC, u.id ASC
     LIMIT $2`,
    [matchId, limit],
  );
  // Standard competition ranking: equal points share a rank (1, 2, 2, 4).
  let rank = 0;
  return rows.map((r, i) => {
    if (i === 0 || r.points !== rows[i - 1].points) rank = i + 1;
    return { rank, userId: r.user_id, name: r.name, points: r.points, predictions: r.predictions, exact: r.exact };
  });
}

export async function myPredictions(matchId, userId, limit = 20) {
  const { rows } = await pool.query(
    `SELECT cycle, innings, over, bucket, status, points, actual_runs FROM predictions
     WHERE match_id = $1 AND user_id = $2 ORDER BY id DESC LIMIT $3`,
    [matchId, userId, limit],
  );
  return rows.map((r) => ({
    cycle: r.cycle, innings: r.innings, over: r.over, bucket: r.bucket,
    status: r.status, points: r.points, actualRuns: r.actual_runs,
  }));
}

export { BUCKETS };
