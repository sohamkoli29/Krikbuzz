// Rule-based answers for the common questions. Used when no LLM is set up,
// and as the fallback when the LLM fails or its answer fails the guard.
// Every sentence is built from computed facts, so it can't invent a number.
// Returns null when no rule matches; the caller then refuses.

const has = (q, ...words) => words.some((w) => q.includes(w));
const word = (q, w) => new RegExp(`\\b${w}\\b`).test(q);

function findBatter(q, facts) {
  for (const i of facts.innings) {
    for (const b of i.batters) {
      const [first, ...rest] = b.name.toLowerCase().split(' ');
      const surname = rest.at(-1);
      if (q.includes(b.name.toLowerCase()) || word(q, first) || (surname && surname.length > 3 && word(q, surname))) {
        return { innings: i, batter: b };
      }
    }
  }
  return null;
}

function findBowler(q, facts) {
  for (const i of facts.innings) {
    for (const b of i.bowlers) {
      if (q.includes(b.name.toLowerCase()) || word(q, b.name.toLowerCase().split(' ')[0])) return { innings: i, bowler: b };
    }
  }
  return null;
}

// Questions the stored data can never answer (the future, other matches,
// career stats...). Refused straight away, before any LLM call.
const OUT_OF_SCOPE = ['will win', 'going to win', 'predict', 'weather', 'tomorrow', 'next match', 'career',
  'last season', 'ipl', 'world cup', 'average', 'odds', 'bet'];

export function isOutOfScope(question) {
  const q = question.toLowerCase();
  return OUT_OF_SCOPE.some((w) => new RegExp(`\\b${w}\\b`).test(q));
}

export function answerFromRules(question, facts) {
  const q = question.toLowerCase();
  const cur = facts.current;
  if (isOutOfScope(question)) return null;

  if (has(q, 'top scorer', 'highest score', 'most runs', 'top score', 'highest scorer') && facts.topScorer) {
    const t = facts.topScorer;
    return `${t.name} is the top scorer so far with ${t.runs} runs from ${t.balls} balls.`;
  }
  if (has(q, 'best bowler', 'most wickets', 'best bowling', 'top bowler', 'top wicket') && facts.bestBowler) {
    const b = facts.bestBowler;
    return `${b.name} has the best figures: ${b.wickets} wickets for ${b.runs} runs.`;
  }
  if (has(q, 'most sixes', 'most 6')) {
    return facts.mostSixes ? `${facts.mostSixes.name} has hit the most sixes: ${facts.mostSixes.sixes}.` : 'No sixes have been hit in this match yet.';
  }
  if (has(q, 'won', 'winner', 'result', 'who win')) {
    return facts.result ? `${facts.result.text}.` : `The match is still in progress: ${cur.battingTeam} are ${cur.runs}/${cur.wickets} in innings ${cur.innings}.`;
  }
  if (has(q, 'leaderboard', 'leading the prediction', 'top predictor', 'most points')) {
    const l = facts.leaderboard[0];
    return l ? `${l.name} leads the prediction leaderboard with ${l.points} points.` : 'Nobody has scored prediction points yet.';
  }

  const batter = findBatter(q, facts);
  if (batter) {
    const b = batter.batter;
    return `${b.name} has ${b.runs} runs from ${b.balls} balls (${b.fours} fours, ${b.sixes} sixes), ${b.status}.`;
  }
  const bowler = findBowler(q, facts);
  if (bowler) {
    const b = bowler.bowler;
    return `${b.name} has bowled ${b.overs} overs: ${b.wickets} wickets for ${b.runs} runs, economy ${b.economy}.`;
  }

  if (has(q, 'need', 'required', 'target', 'chase', 'to win')) {
    if (cur.target === null) return `${cur.battingTeam} are batting first, so there is no target yet. They are ${cur.runs}/${cur.wickets}.`;
    if (cur.runsNeeded === null) return `The target was ${cur.target}. ${facts.result ? `${facts.result.text}.` : ''}`.trim();
    return `${cur.battingTeam} need ${cur.runsNeeded} runs from ${cur.ballsLeft} balls to reach the target of ${cur.target}, a required run rate of ${cur.requiredRunRate}.`;
  }
  if (has(q, 'run rate', 'runrate', 'rpo', 'scoring rate')) {
    return `${cur.battingTeam}'s run rate is ${cur.runRate}${cur.requiredRunRate !== null ? `, and the required run rate is ${cur.requiredRunRate}` : ''}.`;
  }
  if (has(q, 'partnership', 'stand')) {
    return cur.partnership
      ? `The current partnership between ${cur.partnership.batters.join(' and ')} is ${cur.partnership.runs} runs from ${cur.partnership.balls} balls.`
      : 'The innings is over, so there is no current partnership.';
  }
  if (has(q, 'last wicket', 'who got out', 'who is out', 'fall of wicket', 'dismissed')) {
    const w = cur.fallOfWickets.at(-1);
    return w ? `The last wicket was ${w.player}, out at ${w.runs}/${w.wicket} after ${w.overs} overs.` : `No wickets have fallen in innings ${cur.innings} yet.`;
  }
  if (has(q, 'who is batting', 'at the crease', 'batting now', 'on strike', 'batters')) {
    return cur.partnership ? `${cur.partnership.batters.join(' and ')} are at the crease.` : 'The innings is over.';
  }
  if (has(q, 'who is bowling', 'bowling now', 'current bowler')) {
    return cur.currentBowler ? `${cur.currentBowler} is bowling.` : 'The innings is over.';
  }
  if (has(q, 'extras', 'wides', 'no-balls', 'no balls', 'byes')) {
    return `Innings ${cur.innings} has ${cur.extras.total} extras: ${cur.extras.wide} wides, ${cur.extras.noball} no-balls, ${cur.extras.bye} byes and ${cur.extras.legbye} leg byes.`;
  }
  if (has(q, 'sixes', 'fours', 'boundaries')) {
    return `Innings ${cur.innings} has ${cur.fours} fours and ${cur.sixes} sixes.`;
  }
  if (has(q, 'wicket')) {
    return `${cur.battingTeam} have lost ${cur.wickets} wickets.`;
  }
  if (has(q, 'score', 'how many runs', "what's the", 'how is the match', 'overs', 'status')) {
    return `${cur.battingTeam} are ${cur.runs}/${cur.wickets} after ${cur.overs} overs in innings ${cur.innings}.`;
  }
  return null;
}
