import { pool, withTransaction } from '../db/pool.js';
import { overOutcome } from '../predictions/rules.js';
import { scoreOver, voidRestOfInnings } from '../predictions/store.js';

// DB row -> the JSON shape sent over REST and WebSocket.
export function rowToBall(row) {
  return {
    type: 'ball',
    matchId: row.match_id,
    seq: row.seq,
    cycle: row.cycle,
    innings: row.innings,
    over: row.over,
    ballInOver: row.ball_in_over,
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    batter: row.batter,
    nonStriker: row.non_striker,
    bowler: row.bowler,
    runs: row.runs_bat + row.extras_runs,
    runsBat: row.runs_bat,
    extras: row.extras_type ? { type: row.extras_type, runs: row.extras_runs } : null,
    legal: row.legal,
    wicket: row.wicket_kind ? { kind: row.wicket_kind, playerOut: row.player_out } : null,
    shot: row.shot_angle === null ? null : { angle: row.shot_angle, distance: row.shot_distance },
    score: row.score,
    commentary: row.commentary,
    ts: row.created_at.toISOString(),
  };
}

// Store one ball and give it the next seq, atomically.
// UPDATE ... RETURNING locks the match row until COMMIT, so two writers can
// never get the same seq, and a failed insert rolls the counter back (no gaps).
// If the ball ends an over, that over's predictions are scored in the SAME
// transaction: scored exactly once, and only if the ball was really stored.
// Returns { ball, events }: events are extra WebSocket messages to publish.
export async function insertBall(matchId, ball, simState) {
  return withTransaction(async (db) => {
    const { rows: m } = await db.query(
      'UPDATE matches SET last_seq = last_seq + 1, sim_state = $2 WHERE id = $1 RETURNING last_seq',
      [matchId, simState],
    );
    if (!m.length) throw new Error(`Unknown match ${matchId}`);
    const seq = m[0].last_seq;
    const { rows } = await db.query(
      `INSERT INTO balls (match_id, seq, cycle, innings, over, ball_in_over, batting_team, bowling_team,
         batter, non_striker, bowler, runs_bat, extras_type, extras_runs, legal, wicket_kind, player_out,
         shot_angle, shot_distance, score)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
       RETURNING *`,
      [
        matchId, seq, ball.cycle, ball.innings, ball.over, ball.ballInOver, ball.battingTeam, ball.bowlingTeam,
        ball.batter, ball.nonStriker, ball.bowler, ball.runsBat, ball.extras?.type ?? null, ball.extras?.runs ?? 0,
        ball.legal, ball.wicket?.kind ?? null, ball.wicket?.playerOut ?? null,
        ball.shot?.angle ?? null, ball.shot?.distance ?? null, ball.score,
      ],
    );
    const stored = rowToBall(rows[0]);

    const events = [];
    const { overEnded, inningsEnded } = overOutcome(ball, simState);
    if (overEnded) {
      const key = { matchId, cycle: ball.cycle, innings: ball.innings, over: ball.over };
      const result = await scoreOver(db, key);
      events.push({ type: 'over', matchId, seq, cycle: ball.cycle, innings: ball.innings, over: ball.over, ...result });
    }
    if (inningsEnded) {
      await voidRestOfInnings(db, { matchId, cycle: ball.cycle, innings: ball.innings });
      events.push({ type: 'innings', matchId, seq, cycle: ball.cycle, innings: ball.innings, score: ball.score });
    }
    return { ball: stored, events };
  });
}

// Every ball after `since`, oldest first. Uses the UNIQUE (match_id, seq) index.
export async function fetchBallsSince(matchId, since) {
  const { rows } = await pool.query(
    'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC',
    [matchId, since],
  );
  return rows.map(rowToBall);
}

// Commentary arrives after the ball was published; store it on the ball row
// so reconnecting fans get it in their replay.
export async function saveCommentary(matchId, seq, text) {
  await pool.query('UPDATE balls SET commentary = $3 WHERE match_id = $1 AND seq = $2', [matchId, seq, text]);
}

// Everything "Ask the match" needs: the current match cycle's balls in order,
// plus the overs per innings and the title.
export async function loadMatchForAsk(matchId) {
  const { rows: m } = await pool.query('SELECT title, sim_state FROM matches WHERE id = $1', [matchId]);
  if (!m.length) return null;
  const { rows } = await pool.query(
    `SELECT * FROM balls WHERE match_id = $1
       AND cycle = (SELECT max(cycle) FROM balls WHERE match_id = $1)
     ORDER BY seq`,
    [matchId],
  );
  return { title: m[0].title, oversPerInnings: m[0].sim_state?.oversPerInnings ?? 3, balls: rows.map(rowToBall) };
}
