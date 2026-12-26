// One line of commentary for every ball, generated AFTER the ball has gone
// out to fans, so it can never delay the live feed.
//
// Per ball: if a fan is connected, the AI is on, nothing else is in flight
// and the budget allows -> ask the LLM (3 s timeout), and check its line.
// Otherwise, or if anything fails -> a template line. Either way the line is
// stored on the ball (so replays include it) and sent as type "commentary".
import { checkGrounded } from '../ask/guard.js';
import { ballFacts, isNotable, templateLine } from './describe.js';

const SYSTEM = [
  'You are a lively cricket commentator.',
  'Write ONE line, at most 20 words, about the single delivery described in the JSON.',
  'Use only the fields given. Do not add any number, player, record or statistic that is not in the JSON.',
  'No hashtags, no emojis, no quotes.',
].join(' ');

export function createCommentary({ llm, budget, hasListeners, saveCommentary, publish, timeoutMs = 3000, log = console }) {
  let inFlight = false;
  const stats = { ai: 0, template: 0, rejected: 0, failed: 0 };

  async function aiLine(ball) {
    const facts = ballFacts(ball);
    const factsText = JSON.stringify(facts);
    const text = await llm.complete({ system: SYSTEM, user: factsText, maxTokens: 60, temperature: 0.7, timeoutMs });
    const line = text.split('\n')[0].replace(/^["']|["']$/g, '').trim();
    const allowedNames = [ball.batter, ball.bowler, ball.nonStriker, ball.wicket?.playerOut].filter(Boolean);
    const check = checkGrounded(line, factsText, allowedNames);
    if (!check.ok || line.length > 200 || line.split(/\s+/).length < 3) {
      stats.rejected += 1;
      log.warn?.('[commentary] rejected AI line', { line, ...check });
      return null;
    }
    return line;
  }

  function wantsAi(ball) {
    // The LLM is only worth a call for the big moments: wickets and
    // boundaries. Dot balls and singles get a template line. This keeps the
    // free-tier quota for Ask, which a fan is actually waiting on. Paused
    // after a 429 (llm.available() false): template, no call, no log spam.
    if (!llm.enabled || inFlight || !isNotable(ball) || !hasListeners(ball.matchId)) return false;
    if (llm.available && !llm.available()) return false;
    return budget.take('commentary');
  }

  async function handle(ball) {
    let text = null;
    let source = 'template';
    if (wantsAi(ball)) {
      inFlight = true;
      try {
        text = await aiLine(ball);
        if (text) source = 'ai';
      } catch (err) {
        stats.failed += 1;
        log.warn?.('[commentary] AI failed, using template:', err.message);
      } finally {
        inFlight = false;
      }
    }
    if (!text) text = templateLine(ball);
    stats[source] += 1;
    await saveCommentary(ball.matchId, ball.seq, text);
    publish({ type: 'commentary', matchId: ball.matchId, seq: ball.seq, text, source });
  }

  return {
    // Fire and forget: called right after the ball is published.
    onBall(ball) {
      handle(ball).catch((err) => log.error?.('[commentary] failed', err.message));
    },
    stats: () => ({ ...stats }),
  };
}
