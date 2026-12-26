// Tests the reconnect replay without a database: the DB read is a fake
// that is slow on purpose, so live balls arrive WHILE the replay runs.
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createHub } from '../src/ws/hub.js';

const ball = (seq) => ({ type: 'ball', matchId: 'demo', seq });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let server;
let hub;
let bus;
let stored; // the "database"
let port;

function connect(query) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?${query}`);
  const received = [];
  ws.on('message', (m) => received.push(JSON.parse(m.toString())));
  return new Promise((resolve, reject) => {
    ws.on('open', () => resolve({ ws, received }));
    ws.on('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.on('error', reject);
  });
}

// Simulator stand-in: store, then publish (same order as the real one).
function bowl(seq) {
  stored.push(ball(seq));
  bus.emit('ball', ball(seq));
}

beforeEach(async () => {
  bus = new EventEmitter();
  stored = [];
  server = http.createServer();
  hub = createHub({
    server,
    matchExists: async (id) => id === 'demo',
    fetchBallsSince: async (_id, since) => {
      const snapshot = stored.filter((b) => b.seq > since);
      await sleep(80); // live balls are bowled while this "query" is in flight
      return snapshot;
    },
    currentSeq: async () => stored.at(-1)?.seq ?? 0,
    bus,
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});

afterEach(async () => {
  hub.close();
  await new Promise((r) => server.close(r));
});

describe('ws hub', () => {
  it('replays missed balls in order, then live balls, with no gaps or duplicates', async () => {
    for (let s = 1; s <= 10; s += 1) bowl(s);
    const { ws, received } = await connect('matchId=demo&since=4');
    // These land during the slow replay query. 11 is also in its snapshot
    // window only if bowled before the query; the hub must cope either way.
    bowl(11);
    await sleep(20);
    bowl(12);
    await sleep(150);
    bowl(13);
    await sleep(50);
    expect(received.map((m) => m.seq)).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(received.every((m) => m.type === 'ball')).toBe(true);
    ws.close();
  });

  it('since=0 replays everything', async () => {
    for (let s = 1; s <= 3; s += 1) bowl(s);
    const { ws, received } = await connect('matchId=demo&since=0');
    await sleep(150);
    expect(received.map((m) => m.seq)).toEqual([1, 2, 3]);
    ws.close();
  });

  it('without since the socket gets live balls only', async () => {
    bowl(1);
    const { ws, received } = await connect('matchId=demo');
    bowl(2);
    await sleep(50);
    expect(received.map((m) => m.seq)).toEqual([2]);
    ws.close();
  });

  it('fans out every ball to every client', async () => {
    const clients = await Promise.all(Array.from({ length: 50 }, () => connect('matchId=demo')));
    for (let s = 1; s <= 5; s += 1) bowl(s);
    await sleep(100);
    for (const c of clients) {
      expect(c.received.map((m) => m.seq)).toEqual([1, 2, 3, 4, 5]);
      c.ws.close();
    }
  });

  it('passes chat / over / leaderboard events through, also during a replay', async () => {
    for (let s = 1; s <= 3; s += 1) bowl(s);
    const { ws, received } = await connect('matchId=demo&since=0');
    bus.emit('event', { type: 'chat', matchId: 'demo', text: 'hi' }); // arrives mid-replay
    bus.emit('event', { type: 'chat', matchId: 'other', text: 'not for you' });
    await sleep(150);
    expect(received.map((m) => m.type)).toEqual(['ball', 'ball', 'ball', 'chat']);
    expect(received.at(-1).text).toBe('hi');
    ws.close();
  });

  it('rejects an unknown match and a bad since', async () => {
    await expect(connect('matchId=nope')).rejects.toThrow('HTTP 404');
    await expect(connect('matchId=demo&since=abc')).rejects.toThrow('HTTP 400');
    await expect(connect('since=1')).rejects.toThrow('HTTP 400');
    await expect(connect('matchId=demo&since=99999999999999999999')).rejects.toThrow('HTTP 400');
  });

  it('counts fans who switched AI commentary on', async () => {
    const a = await connect('matchId=demo');
    const b = await connect('matchId=demo');
    expect(hub.aiCount('demo')).toBe(0);
    a.ws.send(JSON.stringify({ type: 'prefs', aiCommentary: true }));
    b.ws.send('not json');
    await sleep(50);
    expect(hub.aiCount('demo')).toBe(1);
    a.ws.send(JSON.stringify({ type: 'prefs', aiCommentary: false }));
    await sleep(50);
    expect(hub.aiCount('demo')).toBe(0);
    a.ws.close();
    b.ws.close();
  });

  it('a since ahead of the match means live from now, not silence', async () => {
    for (let s = 1; s <= 3; s += 1) bowl(s);
    const { ws, received } = await connect('matchId=demo&since=500');
    await sleep(150);
    bowl(4);
    bowl(5);
    await sleep(50);
    expect(received.map((m) => m.seq)).toEqual([4, 5]);
    ws.close();
  });

  it('fills a gap from the DB when a live ball never arrived (lost pub/sub message)', async () => {
    bowl(1);
    const fan = await connect('matchId=demo&since=0');
    await sleep(150);
    stored.push(ball(2)); // stored, but its publish was lost on the way
    stored.push(ball(3));
    bus.emit('ball', ball(3));
    bowl(4);
    await sleep(250);
    expect(fan.received.filter((m) => m.type === 'ball').map((m) => m.seq)).toEqual([1, 2, 3, 4]);
    fan.ws.close();
  });
});
