// Runs against a REAL Postgres, and only when TEST_DATABASE_URL is set.
// WARNING: it empties the tables, so point it at a throwaway database:
//   TEST_DATABASE_URL=postgres://krikbuzz:krikbuzz@localhost:5433/krikbuzz_test npm test
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bucketFor, openOver, pointsFor } from '../src/predictions/rules.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('predictions + scoring against Postgres', () => {
  let db;
  let store;
  let balls;
  let engine;
  const users = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = url; // must be set before the pool module loads
    db = await import('../src/db/pool.js');
    const { migrate } = await import('../src/db/migrate.js');
    await migrate();
    await db.pool.query('TRUNCATE balls, predictions, chat_messages, users RESTART IDENTITY CASCADE');
    await db.pool.query(`UPDATE matches SET last_seq = 0, sim_state = NULL WHERE id = 'demo'`);
    for (const name of ['Asha', 'Bilal', 'Chitra']) {
      const { rows } = await db.pool.query(
        `INSERT INTO users (email, password_hash, name) VALUES ($1, 'x', $2) RETURNING id`,
        [`${name.toLowerCase()}@test.dev`, name],
      );
      users.push(rows[0].id);
    }
    store = await import('../src/predictions/store.js');
    balls = await import('../src/sim/ballStore.js');
    engine = await import('../src/sim/engine.js');
  });

  afterAll(async () => {
    await db?.pool.end();
  });

  it('locks, dedupes and scores every over of 3 simulated matches exactly', async () => {
    const rng = engine.seededRng(2026);
    let state = engine.initialState({ teams: ['Mumbai Mavericks', 'Chennai Chargers'], oversPerInnings: 3 });
    const placed = new Map(); // "cycle-innings-over" -> [{userId, bucket}]
    const runsPerOver = new Map();
    const pick = ['0-5', '6-10', '11+'];
    let rejectedLocked = 0;
    let rejectedDup = 0;
    let lastBall = null;
    let i = 0;

    while (state.cycle <= 3) {
      // The DB's view of the state is what the server checks against.
      const { rows } = await db.pool.query(`SELECT sim_state FROM matches WHERE id = 'demo'`);
      const open = openOver(rows[0].sim_state ?? state);
      if (rows[0].sim_state) {
        const key = `${open.cycle}-${open.innings}-${open.over}`;
        if (!placed.has(key)) {
          placed.set(key, []);
          for (const [u, userId] of users.entries()) {
            const bucket = pick[(i + u) % 3];
            await store.placePrediction({ matchId: 'demo', userId, innings: open.innings, over: open.over, bucket });
            placed.get(key).push({ userId, bucket });
          }
          // Same fan, same over again -> refused.
          await store.placePrediction({ matchId: 'demo', userId: users[0], innings: open.innings, over: open.over, bucket: '0-5' })
            .catch((e) => { if (e.code === 'DUPLICATE') rejectedDup += 1; });
        }
        // The over currently being bowled (already started) -> refused.
        if (lastBall && !(lastBall.legal && lastBall.ballInOver === 6) && lastBall.cycle === open.cycle) {
          await store.placePrediction({ matchId: 'demo', userId: users[1], innings: lastBall.innings, over: lastBall.over, bucket: '0-5' })
            .catch((e) => { if (e.code === 'LOCKED') rejectedLocked += 1; });
        }
      }
      const { ball, state: next } = engine.nextBall(state, rng);
      await balls.insertBall('demo', ball, next);
      const k = `${ball.cycle}-${ball.innings}-${ball.over}`;
      runsPerOver.set(k, (runsPerOver.get(k) ?? 0) + ball.runs);
      lastBall = ball;
      state = next;
      i += 1;
    }

    expect(rejectedDup).toBe(placed.size);
    expect(rejectedLocked).toBeGreaterThan(50);

    const { rows } = await db.pool.query(`SELECT * FROM predictions WHERE cycle <= 3 ORDER BY id`);
    let scored = 0;
    for (const p of rows) {
      const key = `${p.cycle}-${p.innings}-${p.over}`;
      if (runsPerOver.has(key)) {
        // Every bowled over: scored with the right runs and points.
        expect(p.status, key).toBe('scored');
        expect(p.actual_runs).toBe(runsPerOver.get(key));
        expect(p.points).toBe(pointsFor(p.bucket, bucketFor(runsPerOver.get(key))));
        scored += 1;
      } else {
        // An over that never happened (innings ended early) is void, not wrong.
        expect(p.status, key).toBe('void');
        expect(p.points).toBeNull();
      }
    }
    expect(scored).toBeGreaterThan(30);
    // No duplicates ever reached the table.
    const placedUpToCycle3 = [...placed].filter(([k]) => Number(k.split('-')[0]) <= 3).flatMap(([, v]) => v);
    expect(rows.length).toBe(placedUpToCycle3.length);
  });

  it('leaderboard sums points with shared ranks', async () => {
    const board = await store.getLeaderboard('demo');
    expect(board).toHaveLength(3);
    const { rows } = await db.pool.query(`SELECT user_id, SUM(points)::int AS pts FROM predictions GROUP BY user_id`);
    for (const r of rows) expect(board.find((b) => b.userId === r.user_id).points).toBe(r.pts ?? 0);
    expect(board[0].rank).toBe(1);
  });

  it('a prediction racing the first ball of its over is either in before the ball or refused', async () => {
    const { rows } = await db.pool.query(`SELECT sim_state FROM matches WHERE id = 'demo'`);
    let state = rows[0].sim_state;
    // Move to a point where the open over has NOT started yet (between overs).
    const rng = engine.seededRng(5);
    while ((state.deliveriesInOver ?? 0) !== 0 || state.matchOver) {
      const r = engine.nextBall(state, rng);
      await balls.insertBall('demo', r.ball, r.state);
      state = r.state;
    }
    const open = openOver(state);
    const fans = [];
    for (let n = 0; n < 30; n += 1) {
      const { rows: u } = await db.pool.query(
        `INSERT INTO users (email, password_hash, name) VALUES ($1, 'x', 'Racer') RETURNING id`, [`racer${n}@test.dev`]);
      fans.push(u[0].id);
    }
    // 30 predictions and the over's first ball, all at once.
    const first = engine.nextBall(state, rng);
    const results = await Promise.allSettled([
      ...fans.slice(0, 15).map((userId) => store.placePrediction({ matchId: 'demo', userId, ...open, bucket: '6-10' })),
      balls.insertBall('demo', first.ball, first.state),
      ...fans.slice(15).map((userId) => store.placePrediction({ matchId: 'demo', userId, ...open, bucket: '6-10' })),
    ]);
    const accepted = results.filter((r) => r.status === 'fulfilled' && r.value?.bucket).length;
    const locked = results.filter((r) => r.status === 'rejected' && r.reason.code === 'LOCKED').length;
    expect(accepted + locked).toBe(30); // nothing else went wrong
    // After the ball is in, every new attempt is refused.
    await expect(store.placePrediction({ matchId: 'demo', userId: users[2], ...open, bucket: '6-10' }))
      .rejects.toMatchObject({ code: 'LOCKED' });
    console.log(`race: ${accepted} accepted before the ball, ${locked} locked out`);
  });
});
