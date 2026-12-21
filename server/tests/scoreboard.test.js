import { describe, expect, it } from 'vitest';
import { applyBall, computeScore, emptyScore, formatOvers, runRate } from '../src/score/scoreboard.js';

const ball = (o) => ({ innings: 1, runsBat: 0, extras: null, legal: true, wicket: null, ...o });

describe('formatOvers', () => {
  it('shows overs.balls from legal balls', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(20)).toBe('3.2');
  });
});

describe('runRate', () => {
  it('is 0 before any legal ball', () => expect(runRate(5, 0)).toBe(0));
  it('is runs per 6 legal balls, 2 decimals', () => {
    expect(runRate(12, 6)).toBe(12);
    expect(runRate(10, 7)).toBe(8.57);
  });
});

describe('applyBall', () => {
  it('counts runs off the bat on a legal ball', () => {
    const s = applyBall(emptyScore(1), ball({ runsBat: 4 }));
    expect(s).toMatchObject({ runs: 4, wickets: 0, legalBalls: 1, overs: '0.1', runRate: 24 });
  });

  it('a wide adds a run but is not a legal ball', () => {
    const s = applyBall(emptyScore(1), ball({ extras: { type: 'wide', runs: 1 }, legal: false }));
    expect(s).toMatchObject({ runs: 1, legalBalls: 0, overs: '0.0', runRate: 0 });
  });

  it('a no-ball adds the extra plus bat runs and is not legal', () => {
    const s = applyBall(emptyScore(1), ball({ runsBat: 6, extras: { type: 'noball', runs: 1 }, legal: false }));
    expect(s).toMatchObject({ runs: 7, legalBalls: 0 });
  });

  it('byes and leg-byes are legal and add extras', () => {
    let s = applyBall(emptyScore(1), ball({ extras: { type: 'bye', runs: 4 } }));
    s = applyBall(s, ball({ extras: { type: 'legbye', runs: 1 } }));
    expect(s).toMatchObject({ runs: 5, legalBalls: 2, overs: '0.2' });
  });

  it('counts wickets', () => {
    const s = applyBall(emptyScore(1), ball({ wicket: { kind: 'bowled', playerOut: 'X' } }));
    expect(s.wickets).toBe(1);
  });

  it('does not mutate the input score', () => {
    const before = emptyScore(1);
    applyBall(before, ball({ runsBat: 1 }));
    expect(before.runs).toBe(0);
  });
});

describe('computeScore', () => {
  it('an over with a wide needs 7 deliveries to reach 1.0', () => {
    const balls = [
      ball({ runsBat: 1 }), ball({ extras: { type: 'wide', runs: 1 }, legal: false }),
      ball({}), ball({ runsBat: 4 }), ball({}), ball({ runsBat: 2 }), ball({}),
    ];
    expect(computeScore(balls, 1)).toMatchObject({ runs: 8, legalBalls: 6, overs: '1.0', runRate: 8 });
  });

  it('only counts the requested innings', () => {
    const balls = [ball({ runsBat: 4 }), ball({ innings: 2, runsBat: 6 })];
    expect(computeScore(balls, 2, 5)).toMatchObject({ runs: 6, target: 5 });
  });
});
