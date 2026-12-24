// Code computes every number "Ask the match" may use. The LLM never does
// arithmetic: it only gets this list of facts and must copy from it.
// Pure: balls in, facts out (unit tested against the simulator).
import { formatOvers, runRate } from '../score/scoreboard.js';

const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;

function inningsFacts(balls, innings, oversPerInnings) {
  const list = balls.filter((b) => b.innings === innings);
  if (!list.length) return null;
  const last = list.at(-1);
  const batters = new Map();
  const bowlers = new Map();
  const extras = { wide: 0, noball: 0, bye: 0, legbye: 0 };
  const fallOfWickets = [];
  let fours = 0;
  let sixes = 0;
  let partnership = { runs: 0, balls: 0 };

  const batter = (name) => {
    if (!batters.has(name)) batters.set(name, { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: null });
    return batters.get(name);
  };
  for (const b of list) {
    const bat = batter(b.batter);
    batter(b.nonStriker);
    bat.runs += b.runsBat; // runs off the bat, including off a no-ball
    if (b.extras?.type !== 'wide') bat.balls += 1; // a wide is not a ball faced
    if (b.runsBat === 4) { bat.fours += 1; fours += 1; }
    if (b.runsBat === 6) { bat.sixes += 1; sixes += 1; }
    if (b.extras) extras[b.extras.type] += b.extras.runs;

    if (!bowlers.has(b.bowler)) bowlers.set(b.bowler, { name: b.bowler, legal: 0, runs: 0, wickets: 0 });
    const bw = bowlers.get(b.bowler);
    if (b.legal) bw.legal += 1;
    // Byes and leg byes are not the bowler's fault; wides and no-balls are.
    bw.runs += b.runsBat + (b.extras && ['wide', 'noball'].includes(b.extras.type) ? b.extras.runs : 0);
    if (b.wicket && b.wicket.kind !== 'run out') bw.wickets += 1;

    partnership.runs += b.runs;
    if (b.legal) partnership.balls += 1;
    if (b.wicket) {
      batter(b.wicket.playerOut).out = b.wicket.kind === 'run out' ? 'run out' : `${b.wicket.kind} by ${b.bowler}`;
      fallOfWickets.push({ wicket: b.score.wickets, runs: b.score.runs, overs: b.score.overs, player: b.wicket.playerOut });
      partnership = { runs: 0, balls: 0 };
    }
  }

  const score = last.score;
  const target = score.target ?? null;
  const ballsLeft = oversPerInnings * 6 - score.legalBalls;
  const finished = score.wickets >= 10 || ballsLeft <= 0 || (target !== null && score.runs >= target);
  const atCrease = finished ? [] : [last.batter, last.nonStriker].filter((n) => n !== last.wicket?.playerOut);

  return {
    innings,
    battingTeam: last.battingTeam,
    bowlingTeam: last.bowlingTeam,
    runs: score.runs,
    wickets: score.wickets,
    overs: score.overs,
    runRate: score.runRate,
    target,
    runsNeeded: target !== null && !finished ? target - score.runs : null,
    ballsLeft: finished ? 0 : ballsLeft,
    requiredRunRate: target !== null && !finished && ballsLeft > 0 ? runRate(target - score.runs, ballsLeft) : null,
    finished,
    fours,
    sixes,
    extras: { total: extras.wide + extras.noball + extras.bye + extras.legbye, ...extras },
    batters: [...batters.values()].map((b) => ({
      ...b,
      strikeRate: b.balls ? r1((b.runs / b.balls) * 100) : 0,
      status: b.out ?? (atCrease.includes(b.name) ? 'not out, batting' : 'not out'),
    })),
    bowlers: [...bowlers.values()].map((b) => ({
      name: b.name, overs: formatOvers(b.legal), runs: b.runs, wickets: b.wickets,
      economy: b.legal ? r2((b.runs * 6) / b.legal) : 0,
    })),
    fallOfWickets,
    partnership: finished ? null : { ...partnership, batters: atCrease },
    currentBowler: finished ? null : last.bowler,
  };
}

function result(first, second) {
  if (!second?.finished) return null;
  if (second.runs >= second.target) {
    const margin = 10 - second.wickets;
    return { winner: second.battingTeam, text: `${second.battingTeam} won by ${margin} wicket${margin === 1 ? '' : 's'}` };
  }
  if (second.runs === second.target - 1) return { winner: null, text: 'The match was tied' };
  const margin = first.runs - second.runs;
  return { winner: first.battingTeam, text: `${first.battingTeam} won by ${margin} run${margin === 1 ? '' : 's'}` };
}

export function computeFacts({ balls, oversPerInnings, title, leaderboard = [] }) {
  if (!balls.length) return null;
  const cycle = balls.at(-1).cycle;
  const mine = balls.filter((b) => b.cycle === cycle);
  const innings = [1, 2].map((i) => inningsFacts(mine, i, oversPerInnings)).filter(Boolean);
  const allBatters = innings.flatMap((i) => i.batters);
  const allBowlers = innings.flatMap((i) => i.bowlers);
  const topScorer = [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] ?? null;
  const bestBowler = [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] ?? null;
  const mostSixes = [...allBatters].sort((a, b) => b.sixes - a.sixes)[0];
  return {
    title,
    matchNumber: cycle,
    oversPerInnings,
    current: innings.at(-1),
    innings,
    result: result(innings[0], innings[1]),
    topScorer,
    bestBowler,
    mostSixes: mostSixes?.sixes ? mostSixes : null,
    leaderboard: leaderboard.slice(0, 3),
    players: [...new Set([...allBatters.map((b) => b.name), ...allBowlers.map((b) => b.name)])],
  };
}

// The facts as numbered plain-text lines: this exact text is what the LLM sees
// and what the post-check compares numbers against.
export function factsToText(f) {
  const lines = [];
  lines.push(`Match: ${f.title}, demo match number ${f.matchNumber}, ${f.oversPerInnings} overs per innings.`);
  if (f.result) lines.push(`Result: ${f.result.text}.`);
  else lines.push(`Status: in progress, innings ${f.current.innings}, ${f.current.battingTeam} batting.`);
  for (const i of f.innings) {
    const head = `Innings ${i.innings} (${i.battingTeam} batting, ${i.bowlingTeam} bowling): ${i.runs}/${i.wickets} in ${i.overs} overs, run rate ${i.runRate}`;
    lines.push(`${head}${i.finished ? ', innings finished' : ''}.`);
    if (i.target !== null) lines.push(`Innings ${i.innings} target: ${i.target}.${i.runsNeeded !== null ? ` Needs ${i.runsNeeded} runs from ${i.ballsLeft} balls, required run rate ${i.requiredRunRate}.` : ''}`);
    lines.push(`Innings ${i.innings} boundaries: ${i.fours} fours, ${i.sixes} sixes. Extras ${i.extras.total} (wides ${i.extras.wide}, no-balls ${i.extras.noball}, byes ${i.extras.bye}, leg byes ${i.extras.legbye}).`);
    for (const b of i.batters) {
      lines.push(`Innings ${i.innings} batter ${b.name}: ${b.runs} runs from ${b.balls} balls, ${b.fours} fours, ${b.sixes} sixes, strike rate ${b.strikeRate}, ${b.status}.`);
    }
    for (const b of i.bowlers) {
      lines.push(`Innings ${i.innings} bowler ${b.name}: ${b.overs} overs, ${b.runs} runs, ${b.wickets} wickets, economy ${b.economy}.`);
    }
    for (const w of i.fallOfWickets) {
      lines.push(`Innings ${i.innings} wicket ${w.wicket}: ${w.player} out at ${w.runs}/${w.wicket} after ${w.overs} overs.`);
    }
    if (i.partnership) lines.push(`Innings ${i.innings} current partnership: ${i.partnership.batters.join(' and ')}, ${i.partnership.runs} runs from ${i.partnership.balls} balls. Bowling now: ${i.currentBowler}.`);
  }
  if (f.topScorer) lines.push(`Top scorer of the match so far: ${f.topScorer.name}, ${f.topScorer.runs} runs from ${f.topScorer.balls} balls.`);
  if (f.bestBowler) lines.push(`Best bowler of the match so far: ${f.bestBowler.name}, ${f.bestBowler.wickets} wickets for ${f.bestBowler.runs} runs.`);
  if (f.mostSixes) lines.push(`Most sixes: ${f.mostSixes.name}, ${f.mostSixes.sixes}.`);
  f.leaderboard.forEach((l) => lines.push(`Prediction leaderboard rank ${l.rank}: ${l.name}, ${l.points} points.`));
  return lines.join('\n');
}
