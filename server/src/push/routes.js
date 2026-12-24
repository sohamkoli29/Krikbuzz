// /api/push: no login needed, so any visitor can turn on wicket alerts.
import { Router } from 'express';
import { isPushEndpoint } from './service.js';

export function pushRouter({ push, store, limiter, matchExists }) {
  const router = Router();

  router.get('/key', (_req, res) => {
    if (!push?.enabled) return res.status(404).json({ error: 'Push is not configured' });
    return res.json({ publicKey: push.publicKey });
  });

  router.post('/subscribe', async (req, res) => {
    if (!push?.enabled) return res.status(404).json({ error: 'Push is not configured' });
    const limit = await limiter.check(`push:${req.ip}`);
    if (!limit.allowed) return res.status(429).json({ error: 'Too many requests', retryAfterMs: limit.retryAfterMs });
    const { subscription, matchId } = req.body ?? {};
    const endpoint = subscription?.endpoint;
    const { p256dh, auth } = subscription?.keys ?? {};
    if (typeof endpoint !== 'string' || endpoint.length > 1000 || !isPushEndpoint(endpoint)) {
      return res.status(400).json({ error: 'subscription.endpoint must be a browser push service URL' });
    }
    if (typeof p256dh !== 'string' || typeof auth !== 'string' || p256dh.length > 200 || auth.length > 100) {
      return res.status(400).json({ error: 'subscription.keys.p256dh and auth are required' });
    }
    if (typeof matchId !== 'string' || !(await matchExists(matchId))) return res.status(404).json({ error: 'Match not found' });
    await store.save({ endpoint, p256dh, auth, matchId });
    return res.status(201).json({ ok: true });
  });

  router.post('/unsubscribe', async (req, res) => {
    const endpoint = req.body?.endpoint;
    if (typeof endpoint !== 'string') return res.status(400).json({ error: 'endpoint is required' });
    await store.remove(endpoint);
    return res.json({ ok: true });
  });

  return router;
}
