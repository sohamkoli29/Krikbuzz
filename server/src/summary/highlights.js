// G2: innings summary with 3 highlights. Code picks the moments and
// computes every number; the LLM may only reword the headline.
// Pure: balls in, summary facts out.
import { computeFacts } from '../ask/facts.js';

// The over (0-based index) that went for the most runs in this innings.
function bestOver(list) {
  const overs = new Map();
  for (const b of list) overs.set(b.over, (overs.get(b.over) ?? 0) + b.runs);
  let best = null;
  for (const [over, runs] of overs) if (!best || runs > best.runs) best = { over, runs };
  return best;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// "1.0" -> "1 over", "2.0" -> "2 overs", "1.3" -> "1.3 overs"
const oversText = (o) => (o.endsWith('.0') ? plural(Number(o.slice(0, -2)), 'over') : `${o} overs`);

export function inningsSummaryFacts({ balls, oversPerInnings, title, cycle, innings }) {
  const mine = balls.filter((b) => b.cycle === cycle && b.innings <= innings);
  const facts = computeFacts({ balls: mine, oversPerInnings, title });
  const inn = facts?.innings.find((i) => i.innings === innings);
  if (!inn) return null;
  const list = mine.filter((b) => b.innings === innings);

  const top = [...inn.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const bowler = [...inn.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const over = bestOver(list);

  const highlights = [];
  if (top) highlights.push(`${top.name} top-scored with ${top.runs} from ${top.balls} balls (${plural(top.fours, 'four')}, ${plural(top.sixes, 'six', 'sixes')}).`);
  if (over) highlights.push(`Over ${over.over + 1} was the biggest, going for ${plural(over.runs, 'run')}.`);
  if (bowler && bowler.wickets > 0) {
    highlights.push(`${bowler.name} took ${bowler.wickets} for ${bowler.runs} in ${oversText(bowler.overs)}.`);
  } else if (bowler) {
    highlights.push(`${bowler.name} was the tightest bowler: ${plural(bowler.runs, 'run')} in ${oversText(bowler.overs)}.`);
  }
  if (highlights.length < 3) highlights.push(`${plural(inn.fours, 'four')} and ${plural(inn.sixes, 'six', 'sixes')} in the innings.`);

  const result = innings === 2 ? facts.result : null;
  const headline =
    `${inn.battingTeam} made ${inn.runs}/${inn.wickets} in ${oversText(inn.overs)}.` +
    (result ? ` ${result.text}.` : ` ${inn.bowlingTeam} need ${inn.runs + 1} to win.`);

  // The exact text the LLM sees and the guard checks numbers against.
  const factsText = [headline, ...highlights, `Run rate ${inn.runRate}. Extras ${inn.extras.total}.`].join('\n');
  const players = [...new Set([...inn.batters.map((b) => b.name), ...inn.bowlers.map((b) => b.name)])];
  return { cycle, innings, battingTeam: inn.battingTeam, headline, highlights: highlights.slice(0, 3), factsText, players, result };
}
