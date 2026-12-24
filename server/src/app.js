import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { authRouter } from './routes/auth.js';
import { matchesRouter } from './routes/matches.js';
import { pushRouter } from './push/routes.js';

const CLIENT_DIST = fileURLToPath(new URL('../../client/dist', import.meta.url));

export function createApp(deps) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind the host's proxy: real client IP for rate limits
  app.use(express.json({ limit: '10kb' }));

  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  // Demo fan login for reviewers (only when DEMO_EMAIL / DEMO_PASSWORD are set).
  app.get('/api/demo-account', (_req, res) => {
    if (!deps?.demo) return res.status(404).json({ error: 'No demo account' });
    return res.json({ email: deps.demo.email, password: deps.demo.password });
  });
  app.use('/api/auth', authRouter);
  app.use('/api/matches', matchesRouter(deps));
  if (deps?.push) app.use('/api/push', pushRouter(deps.push));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  // Single origin: the same server serves the built React app.
  if (existsSync(CLIENT_DIST)) {
    // Vite puts a content hash in every file name under /assets, so those can
    // be cached for a year. index.html is never cached, so a deploy shows at once.
    app.use('/assets', express.static(`${CLIENT_DIST}/assets`, { immutable: true, maxAge: '1y' }));
    // The service worker must never be cached by HTTP, or a deploy could
    // leave fans on an old worker for a long time.
    app.get('/sw.js', (_req, res) => res.sendFile('sw.js', { root: CLIENT_DIST, maxAge: 0, headers: { 'Service-Worker-Allowed': '/' } }));
    app.use(express.static(CLIENT_DIST, { index: false, maxAge: '1h' }));
    // SPA fallback: any other GET returns index.html so client routes work on refresh.
    app.use((req, res, next) => {
      if ((req.method !== 'GET' && req.method !== 'HEAD') || req.path.startsWith('/ws')) return next();
      res.sendFile('index.html', { root: CLIENT_DIST, maxAge: 0 });
    });
  }

  // Express 5 forwards async errors here automatically.
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Body too large' });
    console.error('[http]', err);
    return res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
