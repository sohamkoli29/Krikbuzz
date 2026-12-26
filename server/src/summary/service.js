// Runs when an innings ends, off the ball path (fire-and-forget), like
// commentary: the live feed never waits for it.
//  1. code computes the summary facts and the 3 highlights,
//  2. if the LLM is on and the budget allows, it rewrites ONLY the headline
//     as one lively sentence from those facts,
//  3. the grounding guard checks that sentence (numbers + player names);
//     if it fails, or the LLM is off, the code headline is used,
//  4. stored (late joiners get it from REST) and pushed as type "summary".
import { checkGrounded } from '../ask/guard.js';
import { inningsSummaryFacts } from './highlights.js';

const SYSTEM = [
  'You write a one-sentence cricket innings summary for fans.',
  'Use ONLY the FACTS. Copy numbers exactly; never calculate or add a number or a player that is not in FACTS.',
  'At most 30 words. No hashtags, no emojis.',
].join(' ');

export function createSummary({ llm, budget, loadBalls, saveSummary, publish, timeoutMs = 6000, log = console }) {
  async function build(evt) {
    const data = await loadBalls(evt.matchId, evt.cycle);
    if (!data) return null;
    const f = inningsSummaryFacts({ ...data, cycle: evt.cycle, innings: evt.innings });
    if (!f) return null;

    let headline = f.headline;
    let source = 'rules';
    if (llm.enabled && budget.take('summary')) {
      try {
        const line = (await llm.complete({ system: SYSTEM, user: `FACTS:\n${f.factsText}`, maxTokens: 100, temperature: 0.5, timeoutMs })).trim();
        const check = checkGrounded(line, f.factsText, f.players);
        // A bare team name passes the number check, so also demand a real
        // sentence: at least 5 words. Anything shorter is a cut-off reply.
        if (line && check.ok && line.split(/\s+/).length >= 5) {
          headline = line;
          source = 'ai';
        } else log.warn?.('[summary] AI line failed the grounding check', { line, ...check });
      } catch (err) {
        log.warn?.('[summary] AI failed, using the code headline:', err.message);
      }
    }
    return {
      type: 'summary',
      matchId: evt.matchId,
      seq: evt.seq,
      cycle: f.cycle,
      innings: f.innings,
      battingTeam: f.battingTeam,
      headline,
      highlights: f.highlights,
      result: f.result?.text ?? null,
      source,
    };
  }

  function onInnings(evt) {
    build(evt)
      .then(async (summary) => {
        if (!summary) return;
        await saveSummary(summary);
        publish(summary);
      })
      .catch((err) => log.error('[summary] failed', err.message));
  }

  return { onInnings, build };
}
