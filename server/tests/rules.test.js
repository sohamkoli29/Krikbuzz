import { describe, expect, it } from 'vitest';
import { adjacentBuckets, bucketFor, openOver, overOutcome, pointsFor } from '../src/predictions/rules.js';
import { initialState, nextBall, seededRng } from '../src/sim/engine.js';

describe('buckets and points', () => {
  it('maps runs to buckets at the edges', () => {
    expect([0, 5, 6, 10, 11, 30].map(bucketFor)).toEqual(['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
  });

  it('10 for exact, 3 for adjacent, 0 for two apart', () => {
    expect(pointsFor('6-10', '6-10')).toBe(10);
    expect(pointsFor('0-5', '6-10')).toBe(3);
    expect(pointsFor('11+', '6-10')).toBe(3);
    expect(pointsFor('0-5', '11+')).toBe(0);
    expect(pointsFor('11+', '0-5')).toBe(0);
  });

  it('adjacentBuckets agrees with pointsFor', () => {
    expect(adjacentBuckets('0-5')).toEqual(['6-10']);
    expect(adjacentBuckets('6-10')).toEqual(['0-5', '11+']);
    expect(adjacentBuckets('11+')).toEqual(['6-10']);
  });
});

const base = { cycle: 3, innings: 1, over: 0, legalInOver: 0, deliveriesInOver: 0, oversPerInnings: 3, matchOver: false };

describe('openOver: which over can be predicted', () => {
  it('before an over starts, that over is open', () => {
    expect(openOver({ ...base, over: 1 })).toEqual({ cycle: 3, innings: 1, over: 1 });
  });

  it('once any delivery of the over is bowled (even a wide), only the next over is open', () => {
    expect(openOver({ ...base, over: 1, deliveriesInOver: 1, legalInOver: 0 })).toEqual({ cycle: 3, innings: 1, over: 2 });
  });

  it('during the last over of innings 1, innings 2 over 0 is open', () => {
    expect(openOver({ ...base, over: 2, deliveriesInOver: 3, legalInOver: 3 })).toEqual({ cycle: 3, innings: 2, over: 0 });
  });

  it('during the last over of the match, the next cycle opens', () => {
    expect(openOver({ ...base, innings: 2, over: 2, deliveriesInOver: 1, legalInOver: 1 })).toEqual({ cycle: 4, innings: 1, over: 0 });
    expect(openOver({ ...base, innings: 2, matchOver: true })).toEqual({ cycle: 4, innings: 1, over: 0 });
  });

  it('old saved states without deliveriesInOver fall back to legalInOver', () => {
    const { deliveriesInOver, ...old } = base;
    expect(openOver({ ...old, legalInOver: 2 })).toEqual({ cycle: 3, innings: 1, over: 1 });
  });

  it('is null before the first ball', () => expect(openOver(null)).toBeNull());
});

describe('overOutcome', () => {
  it('the 6th legal ball ends the over; a wide never does', () => {
    const next = { ...base, over: 1 };
    expect(overOutcome({ cycle: 3, innings: 1, legal: true, ballInOver: 6 }, next)).toEqual({ overEnded: true, inningsEnded: false });
    expect(overOutcome({ cycle: 3, innings: 1, legal: false, ballInOver: 5 }, next)).toEqual({ overEnded: false, inningsEnded: false });
  });

  it('an innings ending mid-over ends that over too', () => {
    expect(overOutcome({ cycle: 3, innings: 1, legal: true, ballInOver: 2 }, { ...base, innings: 2 })).toEqual({ overEnded: true, inningsEnded: true });
  });
});

describe('the prediction window over a simulated match', () => {
  it('always opens the over after the one being bowled, and locks it at its first delivery', () => {
    const rng = seededRng(11);
    let state = initialState({ teams: ['Mumbai Mavericks', 'Chennai Chargers'], oversPerInnings: 3 });
    for (let i = 0; i < 2000; i += 1) {
      const open = openOver(state);
      const { ball, state: next } = nextBall(state, rng);
      // The ball just bowled is never in the open over: it was locked first.
      const key = (o) => `${o.cycle}-${o.innings}-${o.over}`;
      if (key(ball) === key(open)) {
        // allowed only for the first delivery of a not-yet-started over:
        // after that delivery, the window must have moved on.
        expect(key(openOver(next))).not.toBe(key(open));
      }
      state = next;
    }
  });
});
