import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';

// deps are injected so tests can swap the DB and simulator for fakes.
export function matchesRouter({ listMatches, matchExists, fetchBallsSince, simulators }) {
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
