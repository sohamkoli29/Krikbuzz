// Pure scoreboard maths. No I/O, so it is easy to unit test.
//
// Rules:
// - Every delivery's runs count: runs off the bat + extras.
// - Wides and no-balls are NOT legal balls: they add runs but don't
//   advance the over.
// - Byes and leg-byes ARE legal balls (the runs are extras, not the batter's).
// - Overs shown as "overs.balls", e.g. 20 legal balls -> "3.2".
// - Run rate = runs per 6 legal balls.

export function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function runRate(runs, legalBalls) {
  if (legalBalls === 0) return 0;
  return Math.round(((runs * 6) / legalBalls) * 100) / 100;
}

export function emptyScore(innings, target = null) {
  return { innings, runs: 0, wickets: 0, legalBalls: 0, overs: '0.0', runRate: 0, target };
}

export function ballRuns(ball) {
  return ball.runsBat + (ball.extras ? ball.extras.runs : 0);
}

export function isLegal(extras) {
  return !extras || (extras.type !== 'wide' && extras.type !== 'noball');
}

// Returns a NEW score object with one ball applied.
export function applyBall(score, ball) {
  const runs = score.runs + ballRuns(ball);
  const wickets = score.wickets + (ball.wicket ? 1 : 0);
  const legalBalls = score.legalBalls + (ball.legal ? 1 : 0);
  return {
    ...score,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: runRate(runs, legalBalls),
  };
}

// Scoreboard for one innings, rebuilt from its balls in seq order.
export function computeScore(balls, innings, target = null) {
  return balls.filter((b) => b.innings === innings).reduce(applyBall, emptyScore(innings, target));
}
