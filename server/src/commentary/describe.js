// Turns one stored ball into words. Pure functions: the same ball always
// gives the same template line, which makes them easy to test.

// 0° = straight back past the bowler, clockwise for a right-hander.
const REGIONS = [
  'straight down the ground', 'towards long-on', 'through mid-wicket', 'fine down the leg side',
  'behind the wicket', 'down to third man', 'through point', 'through the covers',
];

export function shotRegion(angle) {
  if (angle === null || angle === undefined) return null;
  return REGIONS[Math.floor(((angle + 22.5) % 360) / 45)];
}

export function ballLabel(ball) {
  return `${ball.over}.${ball.ballInOver}`;
}

export function outcome(ball) {
  if (ball.wicket) return `WICKET (${ball.wicket.kind})`;
  if (ball.extras?.type === 'wide') return ball.extras.runs > 1 ? `${ball.extras.runs} wides` : 'wide';
  if (ball.extras?.type === 'noball') return ball.runsBat ? `no-ball, ${ball.runsBat} off the bat` : 'no-ball';
  if (ball.extras?.type === 'bye') return `${ball.extras.runs} bye${ball.extras.runs > 1 ? 's' : ''}`;
  if (ball.extras?.type === 'legbye') return `${ball.extras.runs} leg bye${ball.extras.runs > 1 ? 's' : ''}`;
  if (ball.runsBat === 6) return 'SIX';
  if (ball.runsBat === 4) return 'FOUR';
  if (ball.runsBat === 0) return 'dot ball';
  return `${ball.runsBat} run${ball.runsBat > 1 ? 's' : ''}`;
}

export function isNotable(ball) {
  return Boolean(ball.wicket) || ball.runsBat >= 4;
}

// The ONLY data the commentary prompt sees: this one ball.
export function ballFacts(ball) {
  return {
    ball: ballLabel(ball),
    bowler: ball.bowler,
    batter: ball.batter,
    outcome: outcome(ball),
    runs: ball.runs,
    shot: shotRegion(ball.shot?.angle),
    playerOut: ball.wicket?.playerOut ?? null,
    score: `${ball.score.runs}/${ball.score.wickets}`,
    overs: ball.score.overs,
    target: ball.score.target ?? null,
  };
}

const pick = (list, seq) => list[seq % list.length];

// Fallback line, used whenever the AI is off, busy, out of budget, slow or wrong.
export function templateLine(ball) {
  const { bowler, batter, seq } = ball;
  const where = shotRegion(ball.shot?.angle);
  if (ball.wicket) {
    return pick([
      `OUT! ${ball.wicket.playerOut} has to go, ${ball.wicket.kind}. ${bowler} strikes.`,
      `${bowler} gets the breakthrough: ${ball.wicket.playerOut}, ${ball.wicket.kind}.`,
    ], seq);
  }
  if (ball.runsBat === 6) return pick([`${batter} launches it ${where} for SIX!`, `Huge hit from ${batter}, that's SIX ${where}.`], seq);
  if (ball.runsBat === 4) return pick([`${batter} finds the gap ${where}, FOUR.`, `Cracking shot by ${batter}, FOUR ${where}.`], seq);
  if (ball.extras?.type === 'wide') return `${bowler} strays down the leg side, wide called.`;
  if (ball.extras?.type === 'noball') return `No-ball from ${bowler}, and a free hit to come.`;
  if (ball.extras?.type === 'bye' || ball.extras?.type === 'legbye') return `It beats everyone and they scamper through for ${outcome(ball)}.`;
  if (ball.runsBat === 0) return pick([`${bowler} to ${batter}, solid defence, no run.`, `Dot ball, ${batter} can't get it away.`], seq);
  return pick([`${batter} works it ${where ?? 'into the gap'} for ${outcome(ball)}.`, `${bowler} to ${batter}, pushed ${where ?? 'away'} for ${outcome(ball)}.`], seq);
}
