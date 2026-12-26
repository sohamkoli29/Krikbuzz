// AI features with a FAKE LLM: we control exactly what "the model" says,
// including lies, slowness and errors, and check what fans would see.
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkGrounded, extractNumbers } from '../src/ask/guard.js';
import { computeFacts, factsToText } from '../src/ask/facts.js';
import { answerFromRules } from '../src/ask/rules.js';
import { REFUSAL, createAsk } from '../src/ask/service.js';
import { createLlm } from '../src/llm/client.js';
import { createBudget } from '../src/llm/budget.js';
import { createCommentary } from '../src/commentary/service.js';
import { ballFacts, shotRegion, templateLine } from '../src/commentary/describe.js';
import { createModerator } from '../src/chat/moderation.js';
import { initialState, nextBall, seededRng } from '../src/sim/engine.js';
import { computeScore } from '../src/score/scoreboard.js';

const quiet = { warn: () => {}, error: () => {} };
const TEAMS = ['Mumbai Mavericks', 'Chennai Chargers'];

function simulate(n, seed = 7) {
  const rng = seededRng(seed);
  let state = initialState({ teams: TEAMS, oversPerInnings: 3 });
  const balls = [];
  for (let i = 0; i < n; i += 1) {
    const r = nextBall(state, rng);
    balls.push({ ...r.ball, seq: i + 1, matchId: 'demo' });
    state = r.state;
  }
  return balls;
}

const fakeLlm = (reply) => ({ enabled: true, complete: vi.fn(async () => (typeof reply === 'function' ? reply() : reply)) });
const openBudget = () => createBudget({ perMinute: { commentary: 100, moderation: 100, ask: 100 }, daily: 1000 });

describe('guard: numbers and names must come from the facts', () => {
  it('extracts digits and number words, not FOUR/SIX shots', () => {
    expect(extractNumbers('34/2 in 3.4 overs, two sixes')).toEqual([34, 2, 3.4, 2]);
    expect(extractNumbers('FOUR! What a SIX')).toEqual([]);
  });

  it('rejects any number that is not in the facts', () => {
    const facts = 'Arjun Mehta: 23 runs from 14 balls.';
    expect(checkGrounded('Arjun Mehta has 23 runs off 14 balls.', facts, ['Arjun Mehta']).ok).toBe(true);
    const lie = checkGrounded('Arjun Mehta has 23 runs off 14 balls, his 5th fifty.', facts, ['Arjun Mehta']);
    expect(lie.ok).toBe(false);
    expect(lie.badNumbers).toEqual([5]);
  });

  it('rejects players who are not in the facts', () => {
    const r = checkGrounded('Kabir Rao looks dangerous.', 'Arjun Mehta: 23 runs.', ['Arjun Mehta']);
    expect(r.ok).toBe(false);
    expect(r.unknownPlayers).toEqual(['Kabir Rao']);
  });
});

describe('facts are computed by code and agree with the scoreboard', () => {
  const balls = simulate(400);

  it('innings totals match the scoreboard maths, batters and bowlers add up', () => {
    const facts = computeFacts({ balls, oversPerInnings: 3, title: 'Test' });
    const cycle = balls.at(-1).cycle;
    for (const inn of facts.innings) {
      const own = balls.filter((b) => b.cycle === cycle && b.innings === inn.innings);
      const score = computeScore(own, inn.innings, own[0].score.target);
      expect(inn.runs).toBe(score.runs);
      expect(inn.wickets).toBe(score.wickets);
      // Every run is either the batters' or an extra.
      expect(inn.batters.reduce((s, b) => s + b.runs, 0) + inn.extras.total).toBe(inn.runs);
      // Bowler wickets + run outs = wickets.
      const runOuts = own.filter((b) => b.wicket?.kind === 'run out').length;
      expect(inn.bowlers.reduce((s, b) => s + b.wickets, 0) + runOuts).toBe(inn.wickets);
    }
  });

  it('the top scorer really has the most runs', () => {
    const facts = computeFacts({ balls, oversPerInnings: 3, title: 'Test' });
    const max = Math.max(...facts.innings.flatMap((i) => i.batters.map((b) => b.runs)));
    expect(facts.topScorer.runs).toBe(max);
  });

  it('rule answers never contain a number that is not in the facts', () => {
    const questions = ['who is the top scorer?', 'what is the score', 'run rate?', 'how many do they need to win',
      'best bowler', 'current partnership', 'last wicket', 'how many extras', 'how many sixes', 'who won'];
    for (let n = 30; n <= 400; n += 37) {
      const facts = computeFacts({ balls: balls.slice(0, n), oversPerInnings: 3, title: 'Test' });
      const text = factsToText(facts);
      for (const q of questions) {
        const a = answerFromRules(q, facts);
        expect(a, q).toBeTruthy();
        expect(checkGrounded(a, text, facts.players).ok, `${q} -> ${a}`).toBe(true);
      }
    }
  });

  it('rules refuse what the data cannot answer', () => {
    const facts = computeFacts({ balls, oversPerInnings: 3, title: 'Test' });
    for (const q of ['who will win?', "what's the weather", 'what is his career average', 'tell me a joke']) {
      expect(answerFromRules(q, facts), q).toBeNull();
    }
  });
});

describe('Ask the match service', () => {
  const balls = simulate(120);
  const loadMatch = async () => ({ balls, oversPerInnings: 3, title: 'Test', leaderboard: [] });

  it('uses the AI answer when it passes the guard', async () => {
    const facts = computeFacts({ balls, oversPerInnings: 3, title: 'Test' });
    const t = facts.topScorer;
    const ask = createAsk({ llm: fakeLlm(`${t.name} leads with ${t.runs} runs.`), budget: openBudget(), loadMatch, log: quiet });
    expect(await ask.answer('demo', 'top scorer?')).toEqual({ answer: `${t.name} leads with ${t.runs} runs.`, source: 'ai' });
  });

  it('throws away an AI answer with an invented number and falls back to the rules', async () => {
    const ask = createAsk({ llm: fakeLlm('The top scorer has 987 runs, a new record.'), budget: openBudget(), loadMatch, log: quiet });
    const res = await ask.answer('demo', 'who is the top scorer?');
    expect(res.source).toBe('rules');
    expect(res.answer).not.toContain('987');
  });

  it('REFUSE from the model becomes a refusal', async () => {
    const ask = createAsk({ llm: fakeLlm('REFUSE'), budget: openBudget(), loadMatch, log: quiet });
    expect(await ask.answer('demo', 'who will win?')).toEqual({ answer: REFUSAL, source: 'refusal' });
  });

  it('no key: rules answer, unknown questions are refused', async () => {
    const ask = createAsk({ llm: { enabled: false }, budget: openBudget(), loadMatch, log: quiet });
    expect((await ask.answer('demo', 'what is the score?')).source).toBe('rules');
    expect(await ask.answer('demo', 'who will win the world cup?')).toEqual({ answer: REFUSAL, source: 'refusal' });
  });

  it('an LLM error falls back to rules', async () => {
    const llm = { enabled: true, complete: async () => { throw new Error('boom'); } };
    const ask = createAsk({ llm, budget: openBudget(), loadMatch, log: quiet });
    expect((await ask.answer('demo', 'run rate?')).source).toBe('rules');
  });
});

describe('commentary', () => {
  const balls = simulate(200);

  it('template lines only use the ball\'s own data', () => {
    for (const b of balls) {
      const line = templateLine(b);
      const names = [b.batter, b.bowler, b.nonStriker, b.wicket?.playerOut].filter(Boolean);
      expect(checkGrounded(line, JSON.stringify(ballFacts(b)), names).ok, line).toBe(true);
    }
  });

  it('maps shot angles to field regions', () => {
    expect(shotRegion(0)).toBe('straight down the ground');
    expect(shotRegion(350)).toBe('straight down the ground');
    expect(shotRegion(90)).toBe('through mid-wicket');
    expect(shotRegion(null)).toBeNull();
  });

  function setup(llm, { listeners = true } = {}) {
    const saved = [];
    const published = [];
    const c = createCommentary({
      llm, budget: openBudget(), hasListeners: () => listeners,
      saveCommentary: async (_m, seq, text) => saved.push({ seq, text }),
      publish: (e) => published.push(e), timeoutMs: 50, log: quiet,
    });
    return { c, saved, published };
  }
  const flush = () => new Promise((r) => setTimeout(r, 20));

  it('uses a good AI line, stores it and publishes it with the ball seq', async () => {
    const b = balls.find((x) => x.runsBat === 4);
    const { c, saved, published } = setup(fakeLlm(`${b.batter} cracks it away for FOUR!`));
    c.onBall(b);
    await flush();
    expect(published[0]).toMatchObject({ type: 'commentary', seq: b.seq, source: 'ai' });
    expect(saved[0].seq).toBe(b.seq);
  });

  it('rejects an AI line that invents a number or a player', async () => {
    const b = balls.find((x) => x.runsBat === 4);
    const { c, published } = setup(fakeLlm(`${b.batter} brings up his 50 with a FOUR!`));
    c.onBall(b);
    await flush();
    expect(published[0].source).toBe('template');
  });

  it('never calls the LLM when nobody is watching', async () => {
    const llm = fakeLlm('x');
    const { c, published } = setup(llm, { listeners: false });
    c.onBall(balls[0]);
    await flush();
    expect(llm.complete).not.toHaveBeenCalled();
    expect(published[0].source).toBe('template');
  });

  it('every ball still gets a line when the LLM fails', async () => {
    const llm = { enabled: true, complete: async () => { throw new Error('timeout'); } };
    const { c, published } = setup(llm);
    balls.slice(0, 5).forEach((b) => c.onBall(b));
    await flush();
    expect(published.map((p) => p.seq).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('moderation layer 2', () => {
  it('blocklist first: obvious abuse never reaches the LLM', async () => {
    const llm = fakeLlm('ALLOW');
    const moderate = createModerator({ llm, budget: openBudget(), log: quiet });
    expect((await moderate('you bastard')).allowed).toBe(false);
    expect(llm.complete).not.toHaveBeenCalled();
  });

  it('AI can block what the list misses', async () => {
    const moderate = createModerator({ llm: fakeLlm('BLOCK'), budget: openBudget(), log: quiet });
    expect(await moderate('people from your city are vermin')).toMatchObject({ allowed: false, layer: 'ai' });
  });

  it('fails open on timeout or error, and with no key', async () => {
    const slow = { enabled: true, complete: async () => { throw new Error('LLM timeout after 1500 ms'); } };
    expect(await createModerator({ llm: slow, budget: openBudget(), log: quiet })('nice shot')).toMatchObject({ allowed: true, layer: 'fail-open' });
    expect(await createModerator({ llm: { enabled: false }, budget: openBudget(), log: quiet })('nice shot')).toMatchObject({ allowed: true });
  });
});

describe('LLM client against a fake OpenAI-compatible server', () => {
  let server;
  let base;
  let lastBody;
  let lastAuth;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        lastBody = JSON.parse(body);
        lastAuth = req.headers.authorization;
        if (lastBody.messages[1].content === 'slow') return setTimeout(() => res.end('{}'), 500);
        if (lastBody.messages[1].content === 'fail') { res.statusCode = 429; return res.end('{}'); }
        res.setHeader('content-type', 'application/json');
        if (lastBody.messages[1].content === 'long') {
          return res.end(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: 'Mumbai Mavericks' } }] }));
        }
        return res.end(JSON.stringify({ choices: [{ message: { content: ' Hello ' } }] }));
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterAll(() => new Promise((r) => server.close(r)));

  const make = () => createLlm({ baseUrl: base, apiKey: 'test-key', model: 'm', reasoningEffort: 'none' });

  it('sends a chat completion with bearer auth and returns trimmed text', async () => {
    expect(await make().complete({ system: 's', user: 'hi' })).toBe('Hello');
    expect(lastAuth).toBe('Bearer test-key');
    expect(lastBody).toMatchObject({ model: 'm', reasoning_effort: 'none', messages: [{ role: 'system' }, { role: 'user', content: 'hi' }] });
  });

  it('times out instead of hanging', async () => {
    await expect(make().complete({ system: 's', user: 'slow', timeoutMs: 100 })).rejects.toThrow('timeout');
  });

  it('turns HTTP errors (rate limit) into an error the caller can fall back from', async () => {
    await expect(make().complete({ system: 's', user: 'fail' })).rejects.toThrow('HTTP 429');
  });

  it('rejects a reply that hit the token limit, so callers fall back', async () => {
    await expect(make().complete({ system: 's', user: 'long' })).rejects.toThrow('cut off');
  });

  it('adds thinking room to max_tokens when reasoning is on', async () => {
    const llm = createLlm({ baseUrl: base, apiKey: 'k', model: 'm', reasoningEffort: 'low', thinkingTokens: 1000 });
    await llm.complete({ system: 's', user: 'hi', maxTokens: 50 });
    expect(lastBody.max_tokens).toBe(1050);
    await make().complete({ system: 's', user: 'hi', maxTokens: 50 });
    expect(lastBody.max_tokens).toBe(50);
  });

  it('pauses every call after a 429 instead of retrying each ball', async () => {
    let t = 1_000_000;
    const warn = [];
    const llm = createLlm({ baseUrl: base, apiKey: 'k', model: 'm', now: () => t, log: { warn: (m) => warn.push(m) } });
    await expect(llm.complete({ system: 's', user: 'fail' })).rejects.toThrow('HTTP 429');
    expect(llm.available()).toBe(false);
    lastBody = null;
    await expect(llm.complete({ system: 's', user: 'hi' })).rejects.toThrow('paused');
    expect(lastBody).toBe(null); // no request was sent during the pause
    t += 61_000;
    expect(await llm.complete({ system: 's', user: 'hi' })).toBe('Hello');
    expect(warn).toHaveLength(1);
  });

  it('is disabled without a key', async () => {
    const llm = createLlm({ baseUrl: base, apiKey: '', model: 'm' });
    expect(llm.enabled).toBe(false);
    await expect(llm.complete({ system: 's', user: 'hi' })).rejects.toThrow('disabled');
  });
});

describe('budget', () => {
  it('per-minute limit, shared daily cap and a reserve for other features', () => {
    let t = 0;
    const b = createBudget({ perMinute: { commentary: 2, ask: 5 }, daily: 4, dailyReserve: { commentary: 2 }, now: () => t });
    expect(b.take('commentary')).toBe(true); // day: 3 left
    expect(b.take('commentary')).toBe(true); // day: 2 left
    expect(b.take('commentary')).toBe(false); // minute limit (2) reached
    t += 60_000;
    expect(b.take('commentary')).toBe(false); // new minute, but only the 2 reserved calls are left
    expect(b.take('ask')).toBe(true); // ask may use the reserve
    expect(b.take('ask')).toBe(true);
    expect(b.take('ask')).toBe(false); // daily cap reached
    expect(b.take('unknown')).toBe(false);
  });

  it('commentary keeps room for big moments', () => {
    const b = createBudget({ perMinute: { commentary: 4 }, daily: 100 });
    expect(b.take('commentary', { keep: 3 })).toBe(true); // ordinary ball: 4 > 3
    expect(b.take('commentary', { keep: 3 })).toBe(false); // 3 left, kept for wickets and boundaries
    expect(b.take('commentary')).toBe(true); // a wicket still gets one
  });
});
