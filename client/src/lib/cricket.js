// Display helpers shared by the components.

export const BUCKETS = [
  { value: '0-5', label: '0–5' },
  { value: '6-10', label: '6–10' },
  { value: '11+', label: '11+' },
];

export function bucketFor(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

// Same rule as the server: 10 exact, 3 adjacent bucket, 0 otherwise.
export function pointsFor(predicted, actual) {
  const order = BUCKETS.map((b) => b.value);
  const d = Math.abs(order.indexOf(predicted) - order.indexOf(actual));
  return d === 0 ? 10 : d === 1 ? 3 : 0;
}

export const bucketLabel = (v) => BUCKETS.find((b) => b.value === v)?.label ?? v;

// Short code shown in the over strip and the feed.
export function ballCode(b) {
  if (b.wicket) return 'W';
  if (b.extras?.type === 'wide') return b.extras.runs > 1 ? `${b.extras.runs}wd` : 'wd';
  if (b.extras?.type === 'noball') return b.runsBat ? `${b.runsBat}nb` : 'nb';
  if (b.extras?.type === 'bye') return `${b.extras.runs}b`;
  if (b.extras?.type === 'legbye') return `${b.extras.runs}lb`;
  return String(b.runsBat);
}

export function ballKind(b) {
  if (b.wicket) return 'wicket';
  if (b.runsBat === 6) return 'six';
  if (b.runsBat === 4) return 'four';
  if (b.extras) return 'extra';
  if (b.runsBat === 0) return 'dot';
  return 'run';
}

// Overs are counted from 0 in the data ("3.4" = over index 3). People say
// "the 4th over" for that one, so the UI shows over + 1.
export const overNumber = (overIndex) => overIndex + 1;

export function spokenBall(b) {
  const s = b.score;
  const what = b.wicket ? `Wicket! ${b.wicket.playerOut} out, ${b.wicket.kind}.` : ballKind(b) === 'six' ? 'Six!' : ballKind(b) === 'four' ? 'Four!' : '';
  return `${b.battingTeam} ${s.runs} for ${s.wickets} after ${s.overs} overs. ${what}`.trim();
}

// Ball label as a scorer writes it: the 6th legal ball of the first over is
// "0.6" (not "1.0"). A wide or no-ball carries the number of the ball that
// will be bowled again.
export function ballLabel(b) {
  const n = b.score.legalBalls;
  if (b.legal) return `${Math.floor((n - 1) / 6)}.${((n - 1) % 6) + 1}`;
  return `${Math.floor(n / 6)}.${(n % 6) + 1}`;
}

// Scorebook mark for a delivery: a dot for no run (scorers literally draw a
// dot), otherwise the same short code as ballCode.
export function scoreMark(b) {
  if (!b.wicket && !b.extras && b.runsBat === 0) return '•';
  return ballCode(b);
}
