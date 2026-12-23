// Pure prediction rules: no DB, so every rule is unit tested.

export const BUCKETS = ['0-5', '6-10', '11+'];

// Runs in an over (extras included) -> its bucket.
export function bucketFor(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

// 10 for the right bucket, 3 for the bucket next to it, 0 otherwise.
// "Next to" = adjacent: 0-5 <-> 6-10 <-> 11+. 0-5 and 11+ are two apart.
export function pointsFor(predicted, actual) {
  const distance = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(actual));
  if (distance === 0) return 10;
  if (distance === 1) return 3;
  return 0;
}

export function adjacentBuckets(bucket) {
  const i = BUCKETS.indexOf(bucket);
  return BUCKETS.filter((_, j) => Math.abs(i - j) === 1);
}

// Which over fans may predict right now, given the simulator's state
// (the state describes the NEXT delivery to be bowled).
//
// Rule: the window for over N+1 is open during over N and locks when the
// first delivery of over N+1 is bowled (a wide counts: the over has started).
// So the open over is always "the next over that hasn't started yet".
export function openOver(state) {
  if (!state) return null;
  const { cycle, innings, over, oversPerInnings } = state;
  if (state.matchOver) return { cycle: cycle + 1, innings: 1, over: 0 };
  const started = (state.deliveriesInOver ?? state.legalInOver) > 0;
  if (!started) return { cycle, innings, over };
  if (over + 1 < oversPerInnings) return { cycle, innings, over: over + 1 };
  if (innings === 1) return { cycle, innings: 2, over: 0 };
  return { cycle: cycle + 1, innings: 1, over: 0 };
}

// After a ball is stored: did it finish its over, and did it finish the innings?
// An innings can end mid-over (all out, or the chase is complete); that over
// still counts as finished and is scored on the runs it got.
export function overOutcome(ball, nextState) {
  const inningsEnded = nextState.matchOver || nextState.innings !== ball.innings || nextState.cycle !== ball.cycle;
  const overEnded = inningsEnded || (ball.legal && ball.ballInOver === 6);
  return { overEnded, inningsEnded };
}
