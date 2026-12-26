import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { BUCKETS } from '../predictions/rules.js';

const CHAT_MAX_LENGTH = 280;

// deps are injected so tests can swap the DB, simulator, chat and predictions for fakes.
export function matchesRouter({ listMatches, matchExists, fetchBallsSince, simulators, predictions, chat, publish, ask, askLimiter, summaries }) {
  const router = Router();

  router.get('/', async (_req, res) => {
    res.json(await listMatches());
  });

  // 404 for an unknown match on every /:id route.
  router.use('/:id', async (req, res, next) => {
    if (!(await matchExists(req.params.id))) return res.status(404).json({ error: 'Match not found' });
    return next();
  });

  router.get('/:id/balls', async (req, res) => {
    const raw = req.query.since ?? '0';
    if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
      return res.status(400).json({ error: 'since must be a non-negative integer' });
    }
    const since = Number(raw);
    if (!Number.isSafeInteger(since)) return res.status(400).json({ error: 'since is too large' });
    res.json({ balls: await fetchBallsSince(req.params.id, since) });
  });

  // ---- Predictions ----
  // Body: { innings, over, bucket }. `over` is 0-based, like the ball's `over`.
  router.post('/:id/predictions', requireAuth, async (req, res) => {
    // Numbers sent as strings ("2") are accepted too: a test client that
    // copies values out of a form or a URL should not get a 400 for that.
    const num = (v) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v);
    const innings = num(req.body?.innings);
    const over = num(req.body?.over);
    const bucket = typeof req.body?.bucket === 'string' ? req.body.bucket.trim() : req.body?.bucket;
    if (![1, 2].includes(innings)) return res.status(400).json({ error: 'innings must be 1 or 2' });
    if (!Number.isInteger(over) || over < 0 || over > 49) {
      return res.status(400).json({ error: 'over must be an integer from 0' });
    }
    if (!BUCKETS.includes(bucket)) {
      return res.status(400).json({ error: `bucket must be one of ${BUCKETS.join(', ')}` });
    }
    try {
      const prediction = await predictions.place({ matchId: req.params.id, userId: req.user.id, innings, over, bucket });
      return res.status(201).json({ prediction });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
      throw err;
    }
  });

  // The logged-in fan's own recent predictions and results.
  router.get('/:id/predictions/mine', requireAuth, async (req, res) => {
    res.json({ predictions: await predictions.mine(req.params.id, req.user.id) });
  });

  router.get('/:id/leaderboard', async (req, res) => {
    res.json(await predictions.leaderboard(req.params.id));
  });

  // ---- Chat ----
  // G2: the latest innings summaries (newest first), for fans who join late.
  router.get('/:id/summaries', async (req, res) => {
    if (!(await matchExists(req.params.id))) return res.status(404).json({ error: 'Match not found' });
    res.json({ summaries: summaries ? await summaries.recent(req.params.id) : [] });
  });

  router.get('/:id/chat', async (req, res) => {
    res.json({ messages: await chat.recent(req.params.id) });
  });

  // Order matters: validate -> rate limit (429) -> moderation (422) -> store -> broadcast.
  // The rate limit runs before moderation, so a spammer can't make us pay for
  // an LLM call on every message, and blocked attempts still use up the quota.
  router.post('/:id/chat', requireAuth, async (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text || text.length > CHAT_MAX_LENGTH) {
      return res.status(400).json({ error: `text must be 1 to ${CHAT_MAX_LENGTH} characters` });
    }
    const limit = await chat.rateLimiter.check(`chat:${req.user.id}`);
    if (!limit.allowed) {
      res.set('Retry-After', String(Math.ceil(limit.retryAfterMs / 1000)));
      return res.status(429).json({ error: 'Too many messages: 5 per 10 seconds', retryAfterMs: limit.retryAfterMs });
    }
    const verdict = await chat.moderate(text);
    if (!verdict.allowed) {
      return res.status(422).json({ error: 'Message blocked by moderation', reason: verdict.reason });
    }
    const message = await chat.save({ matchId: req.params.id, userId: req.user.id, text });
    publish(message); // realtime: every fan of this match gets it over /ws
    return res.status(201).json({ message });
  });

  // ---- Ask the match ----
  // Public, limited per IP. Answers only from this match's computed facts.
  router.post('/:id/ask', async (req, res) => {
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question || question.length > 300) {
      return res.status(400).json({ error: 'question must be 1 to 300 characters' });
    }
    const limit = await askLimiter.check(`ask:${req.ip}`);
    if (!limit.allowed) {
      res.set('Retry-After', String(Math.ceil(limit.retryAfterMs / 1000)));
      return res.status(429).json({ error: 'Too many questions, try again shortly', retryAfterMs: limit.retryAfterMs });
    }
    const { answer, source } = await ask.answer(req.params.id, question);
    return res.json({ answer, source });
  });

  // Admin only. Body (all optional): { action: "step" | "pause" | "resume" | "speed", tickMs }
  // With no action it bowls one ball straight away.
  router.post('/:id/simulate', requireAuth, requireRole('admin'), async (req, res) => {
    const sim = simulators.get(req.params.id);
    if (!sim) return res.status(409).json({ error: 'No simulator running for this match' });
    const action = req.body?.action ?? 'step';
    let ball = null;
    switch (action) {
      case 'step':
        ball = await sim.step();
        break;
      case 'pause':
        sim.pause();
        break;
      case 'resume':
        sim.resume();
        break;
      case 'speed': {
        const ms = Number(req.body?.tickMs);
        if (!Number.isInteger(ms) || ms < 250 || ms > 3000) {
          return res.status(400).json({ error: 'tickMs must be an integer from 250 to 3000' });
        }
        sim.setTickMs(ms);
        break;
      }
      default:
        return res.status(400).json({ error: 'action must be step, pause, resume or speed' });
    }
    return res.json({ ok: true, action, simulator: sim.status(), ball });
  });

  return router;
}
