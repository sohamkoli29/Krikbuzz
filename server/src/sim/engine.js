// Pure ball generator: nextBall(state, rng) -> { ball, state }.
// It never touches the DB or the clock, so it can be tested with a seeded rng.
// The state is plain JSON, so the simulator can save it and resume after a restart.
import { applyBall, emptyScore, isLegal } from '../score/scoreboard.js';
import { SQUADS } from './teams.js';

const WICKET_KINDS = ['bowled', 'caught', 'caught', 'lbw', 'run out', 'stumped', 'caught'];
const BOWLER_SLOTS = [6, 7, 8, 9, 10];

export function initialState({ teams, oversPerInnings, cycle = 1 }) {
  // Alternate which team bats first each cycle.
  const battingIdx = (cycle - 1) % 2;
  return {
    cycle,
    oversPerInnings,
    teams,
    innings: 1,
    battingIdx,
    striker: 0,
    nonStriker: 1,
    nextBatter: 2,
    over: 0,
    legalInOver: 0,
    deliveriesInOver: 0, // includes wides and no-balls: has this over started yet?
    score: emptyScore(1),
    firstInningsRuns: null,
    matchOver: false,
  };
}

// Pick a value from [[value, weight], ...] with weights summing to 1.
function weighted(rng, table) {
  let r = rng();
  for (const [value, weight] of table) {
    if (r < weight) return value;
    r -= weight;
  }
  return table[table.length - 1][0];
}

const BAT_RUNS = [[0, 0.36], [1, 0.32], [2, 0.1], [3, 0.02], [4, 0.13], [6, 0.07]];

function rollDelivery(rng) {
  const r = rng();
  if (r < 0.035) return { runsBat: 0, extras: { type: 'wide', runs: 1 }, wicket: null };
  if (r < 0.055) return { runsBat: weighted(rng, BAT_RUNS), extras: { type: 'noball', runs: 1 }, wicket: null };
  if (r < 0.07) return { runsBat: 0, extras: { type: 'bye', runs: rng() < 0.8 ? 1 : 4 }, wicket: null };
  if (r < 0.085) return { runsBat: 0, extras: { type: 'legbye', runs: rng() < 0.8 ? 1 : 2 }, wicket: null };
  if (r < 0.135) {
    return { runsBat: 0, extras: null, wicket: { kind: WICKET_KINDS[Math.floor(rng() * WICKET_KINDS.length)] } };
  }
  return { runsBat: weighted(rng, BAT_RUNS), extras: null, wicket: null };
}

function rollShot(rng, runsBat, wicket) {
  // Direction for the wagon wheel: only when the ball was hit (or caught).
  if (runsBat === 0 && wicket?.kind !== 'caught') return null;
  const angle = Math.floor(rng() * 360);
  const distance = runsBat >= 4 ? 1 : Math.round((0.25 + rng() * 0.55) * 100) / 100;
  return { angle, distance };
}

export function nextBall(prev, rng = Math.random) {
  // A finished match rolls straight into the next cycle: the demo loops forever.
  const s = prev.matchOver
    ? initialState({ teams: prev.teams, oversPerInnings: prev.oversPerInnings, cycle: prev.cycle + 1 })
    : structuredClone(prev);

  const battingTeam = s.teams[s.battingIdx];
  const bowlingTeam = s.teams[1 - s.battingIdx];
  const batSquad = SQUADS[battingTeam];
  const bowlSquad = SQUADS[bowlingTeam];

  const d = rollDelivery(rng);
  const legal = isLegal(d.extras);
  const batter = batSquad[s.striker];
  const nonStriker = batSquad[s.nonStriker];
  const bowler = bowlSquad[BOWLER_SLOTS[s.over % BOWLER_SLOTS.length]];
  const wicket = d.wicket ? { kind: d.wicket.kind, playerOut: batter } : null;
  const legalInOver = s.legalInOver + (legal ? 1 : 0);

  const ball = {
    cycle: s.cycle,
    innings: s.innings,
    over: s.over,
    ballInOver: legalInOver,
    battingTeam,
    bowlingTeam,
    batter,
    nonStriker,
    bowler,
    runsBat: d.runsBat,
    extras: d.extras,
    runs: d.runsBat + (d.extras ? d.extras.runs : 0),
    legal,
    wicket,
    shot: rollShot(rng, d.runsBat, wicket),
  };

  s.score = applyBall(s.score, ball);
  ball.score = s.score;

  // --- update state for the next delivery ---
  if (wicket && s.score.wickets < 10) {
    s.striker = s.nextBatter;
    s.nextBatter += 1;
  }
  // Batters swap ends on an odd number of runs actually run.
  // (A 1-run wide is the umpire's signal, nobody ran.)
  const ranRuns = d.extras?.type === 'bye' || d.extras?.type === 'legbye' ? d.extras.runs : d.runsBat;
  if (ranRuns % 2 === 1) [s.striker, s.nonStriker] = [s.nonStriker, s.striker];

  s.legalInOver = legalInOver;
  s.deliveriesInOver = (s.deliveriesInOver ?? 0) + 1;
  if (s.legalInOver === 6) {
    s.over += 1;
    s.legalInOver = 0;
    s.deliveriesInOver = 0;
    [s.striker, s.nonStriker] = [s.nonStriker, s.striker]; // ends change at over end
  }

  const allOut = s.score.wickets >= 10;
  const oversDone = s.score.legalBalls >= s.oversPerInnings * 6;
  const chased = s.innings === 2 && s.score.runs >= s.score.target;

  if (s.innings === 1 && (allOut || oversDone)) {
    s.firstInningsRuns = s.score.runs;
    s.innings = 2;
    s.battingIdx = 1 - s.battingIdx;
    s.striker = 0;
    s.nonStriker = 1;
    s.nextBatter = 2;
    s.over = 0;
    s.legalInOver = 0;
    s.deliveriesInOver = 0;
    s.score = emptyScore(2, s.firstInningsRuns + 1);
  } else if (s.innings === 2 && (allOut || oversDone || chased)) {
    s.matchOver = true;
  }

  return { ball, state: s };
}

// Small seeded RNG (mulberry32) for repeatable tests.
export function seededRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
