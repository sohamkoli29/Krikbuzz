import { describe, expect, it } from 'vitest';
import { initialState, nextBall, seededRng } from '../src/sim/engine.js';
import { computeScore } from '../src/score/scoreboard.js';

const TEAMS = ['Mumbai Mavericks', 'Chennai Chargers'];

function run(n, seed = 42, overs = 3) {
  const rng = seededRng(seed);
  let state = initialState({ teams: TEAMS, oversPerInnings: overs });
  const balls = [];
  for (let i = 0; i < n; i += 1) {
    const r = nextBall(state, rng);
    balls.push(r.ball);
    state = r.state;
  }
  return { balls, state };
}

describe('simulator engine', () => {
  it('is deterministic for the same seed', () => {
    expect(run(200, 7).balls).toEqual(run(200, 7).balls);
  });

  it('every ball snapshot matches a scoreboard rebuilt from scratch', () => {
    const { balls } = run(3000);
    const byInnings = new Map();
    for (const b of balls) {
      const key = `${b.cycle}-${b.innings}`;
      if (!byInnings.has(key)) byInnings.set(key, []);
      const list = byInnings.get(key);
      list.push(b);
      expect(b.score).toEqual(computeScore(list, b.innings, b.score.target));
    }
  });

  it('never exceeds the innings limits and loops into new cycles', () => {
    const overs = 3;
    const { balls } = run(3000, 1, overs);
    for (const b of balls) {
      expect(b.score.legalBalls).toBeLessThanOrEqual(overs * 6);
      expect(b.score.wickets).toBeLessThanOrEqual(10);
      expect(b.ballInOver).toBeGreaterThanOrEqual(0);
      expect(b.ballInOver).toBeLessThanOrEqual(6);
      expect(b.legal).toBe(!b.extras || !['wide', 'noball'].includes(b.extras.type));
    }
    expect(balls.at(-1).cycle).toBeGreaterThan(5);
  });

  it('second innings has a target of first innings runs + 1 and stops once chased', () => {
    const { balls } = run(3000, 3);
    const first = balls.filter((b) => b.cycle === 2 && b.innings === 1).at(-1);
    const second = balls.filter((b) => b.cycle === 2 && b.innings === 2);
    expect(second[0].score.target).toBe(first.score.runs + 1);
    // Only the last ball of the chase may reach the target.
    second.slice(0, -1).forEach((b) => expect(b.score.runs).toBeLessThan(b.score.target));
  });

  it('teams swap batting order each cycle', () => {
    const { balls } = run(3000, 5);
    const c1 = balls.find((b) => b.cycle === 1);
    const c2 = balls.find((b) => b.cycle === 2);
    expect(c1.battingTeam).not.toBe(c2.battingTeam);
  });

  it('a bowler never bowls two overs in a row', () => {
    const { balls } = run(1000, 9);
    for (let i = 1; i < balls.length; i += 1) {
      const [a, b] = [balls[i - 1], balls[i]];
      if (a.cycle === b.cycle && a.innings === b.innings && b.over === a.over + 1) {
        expect(b.bowler).not.toBe(a.bowler);
      }
    }
  });
});
