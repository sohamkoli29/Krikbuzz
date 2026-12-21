// HTTP tests with fake data sources (no database needed).
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { signToken } from '../src/auth/tokens.js';

function makeApp() {
  const sim = { step: vi.fn(async () => ({ type: 'ball', seq: 99 })), pause: vi.fn(), resume: vi.fn(), setTickMs: vi.fn(), status: () => ({ running: true }) };
  const app = createApp({
    listMatches: async () => [{ id: 'demo', title: 'Demo' }],
    matchExists: async (id) => id === 'demo',
    fetchBallsSince: async (_id, since) => [{ type: 'ball', seq: since + 1 }],
    simulators: new Map([['demo', sim]]),
  });
  return { app, sim };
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
});
