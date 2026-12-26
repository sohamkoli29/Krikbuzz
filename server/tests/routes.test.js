// HTTP tests with fake data sources (no database needed).
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { signToken } from '../src/auth/tokens.js';
import { createRateLimiter } from '../src/chat/rateLimit.js';
import { checkBlocklist } from '../src/chat/moderation.js';
import { PredictionError } from '../src/predictions/store.js';

function makeApp() {
  const publish = vi.fn();
  const sim = { step: vi.fn(async () => ({ type: 'ball', seq: 99 })), pause: vi.fn(), resume: vi.fn(), setTickMs: vi.fn(), status: () => ({ running: true }) };
  const app = createApp({
    listMatches: async () => [{ id: 'demo', title: 'Demo' }],
    matchExists: async (id) => id === 'demo',
    fetchBallsSince: async (_id, since) => [{ type: 'ball', seq: since + 1 }],
    simulators: new Map([['demo', sim]]),
    publish,
    predictions: {
      place: vi.fn(async (p) => {
        if (p.over === 7) throw new PredictionError(409, 'LOCKED', 'Predictions are only open for the next over', { open: { innings: 1, over: 8 } });
        return { ...p, status: 'open' };
      }),
      mine: async () => [],
      leaderboard: async () => [{ rank: 1, userId: 1, name: 'Fan', points: 10 }],
    },
    chat: {
      rateLimiter: createRateLimiter({ limit: 5, windowMs: 10_000 }),
      moderate: async (text) => checkBlocklist(text),
      save: async ({ matchId, userId, text }) => ({ type: 'chat', matchId, id: 1, user: { id: userId, name: 'Fan' }, text }),
      recent: async () => [],
    },
    ask: { answer: async (_id, q) => ({ answer: `echo: ${q}`, source: 'rules' }) },
    askLimiter: createRateLimiter({ limit: 3, windowMs: 60_000 }),
  });
  return { app, sim, publish };
}

const fan = signToken({ id: 1, role: 'fan' });
const admin = signToken({ id: 2, role: 'admin' });

describe('routes', () => {
  it('GET /api/health', async () => {
    const res = await request(makeApp().app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('GET /api/matches returns a list', async () => {
    const res = await request(makeApp().app).get('/api/matches');
    expect(Array.isArray(res.body)).toBe(true);
  });

  it('GET balls?since returns { balls }', async () => {
    const { app } = makeApp();
    const res = await request(app).get('/api/matches/demo/balls?since=7');
    expect(res.body).toEqual({ balls: [{ type: 'ball', seq: 8 }] });
    expect((await request(app).get('/api/matches/demo/balls?since=-1')).status).toBe(400);
    expect((await request(app).get('/api/matches/nope/balls')).status).toBe(404);
  });

  it('simulate is admin only, enforced on the server', async () => {
    const { app, sim } = makeApp();
    expect((await request(app).post('/api/matches/demo/simulate')).status).toBe(401);
    expect((await request(app).post('/api/matches/demo/simulate').set('Authorization', `Bearer ${fan}`)).status).toBe(403);
    expect((await request(app).post('/api/matches/demo/simulate').set('Authorization', 'Bearer forged.token.here')).status).toBe(401);
    const ok = await request(app).post('/api/matches/demo/simulate').set('Authorization', `Bearer ${admin}`);
    expect(ok.status).toBe(200);
    expect(sim.step).toHaveBeenCalledOnce();
  });

  it('invalid JSON gives 400, unknown /api path gives 404', async () => {
    const { app } = makeApp();
    const bad = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{oops');
    expect(bad.status).toBe(400);
    expect((await request(app).get('/api/nothing')).status).toBe(404);
  });

  it('predictions: auth required, body validated, lock errors passed through', async () => {
    const { app } = makeApp();
    const url = '/api/matches/demo/predictions';
    const auth = { Authorization: `Bearer ${fan}` };
    expect((await request(app).post(url).send({ innings: 1, over: 2, bucket: '0-5' })).status).toBe(401);
    expect((await request(app).post(url).set(auth).send({ innings: 3, over: 2, bucket: '0-5' })).status).toBe(400);
    expect((await request(app).post(url).set(auth).send({ innings: 1, over: 'two', bucket: '0-5' })).status).toBe(400);
    expect((await request(app).post(url).set(auth).send({ innings: 1, over: 2.5, bucket: '0-5' })).status).toBe(400);
    expect((await request(app).post(url).set(auth).send({ innings: 1, over: 2, bucket: '5-10' })).status).toBe(400);
    const ok = await request(app).post(url).set(auth).send({ innings: 1, over: 2, bucket: '11+' });
    expect(ok.status).toBe(201);
    // digits sent as strings are read as numbers
    expect((await request(app).post(url).set(auth).send({ innings: '1', over: '2', bucket: '6-10' })).status).toBe(201);
    const locked = await request(app).post(url).set(auth).send({ innings: 1, over: 7, bucket: '11+' });
    expect(locked.status).toBe(409);
    expect(locked.body).toMatchObject({ code: 'LOCKED', open: { innings: 1, over: 8 } });
  });

  it('leaderboard is public', async () => {
    const res = await request(makeApp().app).get('/api/matches/demo/leaderboard');
    expect(res.status).toBe(200);
    expect(res.body[0]).toMatchObject({ rank: 1, points: 10 });
  });

  it('chat: 201 and broadcast, 422 when blocked, 429 on the 6th in 10 s', async () => {
    const { app, publish } = makeApp();
    const url = '/api/matches/demo/chat';
    const auth = { Authorization: `Bearer ${fan}` };
    expect((await request(app).post(url).send({ text: 'hi' })).status).toBe(401);
    expect((await request(app).post(url).set(auth).send({ text: '   ' })).status).toBe(400);
    const ok = await request(app).post(url).set(auth).send({ text: 'What a six!' });
    expect(ok.status).toBe(201);
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ type: 'chat', text: 'What a six!' }));
    const bad = await request(app).post(url).set(auth).send({ text: 'umpire is a bastard' });
    expect(bad.status).toBe(422);
    expect(publish).toHaveBeenCalledTimes(1); // blocked messages are never broadcast
    for (let i = 0; i < 3; i += 1) expect((await request(app).post(url).set(auth).send({ text: `msg ${i}` })).status).toBe(201);
    const limited = await request(app).post(url).set(auth).send({ text: 'one too many' });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('ask: { answer }, 400 on a bad body, 429 when over the per-IP limit', async () => {
    const { app } = makeApp();
    const url = '/api/matches/demo/ask';
    expect((await request(app).post(url).send({})).status).toBe(400);
    expect((await request(app).post(url).send({ question: 'x'.repeat(301) })).status).toBe(400);
    const ok = await request(app).post(url).send({ question: 'who is the top scorer?' });
    expect(ok.status).toBe(200);
    expect(ok.body.answer).toBe('echo: who is the top scorer?');
    await request(app).post(url).send({ question: 'a' });
    await request(app).post(url).send({ question: 'b' });
    expect((await request(app).post(url).send({ question: 'c' })).status).toBe(429);
    expect((await request(app).post('/api/matches/nope/ask').send({ question: 'a' })).status).toBe(404);
  });
});

describe('GET /api/demo-account', () => {
  it('404 when no demo account is configured', async () => {
    const { app } = makeApp();
    await request(app).get('/api/demo-account').expect(404);
  });
  it('returns the demo fan login when configured', async () => {
    const app = createApp({ demo: { email: 'demo@krikbuzz.dev', password: 'watchlive26' } });
    const res = await request(app).get('/api/demo-account').expect(200);
    expect(res.body).toEqual({ email: 'demo@krikbuzz.dev', password: 'watchlive26' });
  });
});
