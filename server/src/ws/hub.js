// Plain WebSocket hub (the `ws` library, not Socket.IO).
//
// URL: /ws?matchId=<id>&since=<seq>
//
// Reconnect replay, step by step:
//  1. Subscribe the socket to live balls FIRST, but buffer them (replaying = true).
//  2. Read every stored ball with seq > since from the DB and send them in order.
//  3. Flush the buffer, skipping any seq that step 2 already sent.
//  4. Mark the socket live; new balls are sent straight away.
// Querying first and subscribing afterwards would lose a ball bowled
// between the query and the subscribe. Subscribing first closes that gap,
// and the seq check removes the duplicates the overlap creates.
import { WebSocketServer, WebSocket } from 'ws';

const MAX_BUFFERED_BYTES = 1_000_000; // a client this far behind is too slow: drop it
const HEARTBEAT_MS = 30_000;

function rejectUpgrade(socket, status, text) {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

export function createHub({ server, path = '/ws', matchExists, fetchBallsSince, bus }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const rooms = new Map(); // matchId -> Set<client>

  function join(client) {
    if (!rooms.has(client.matchId)) rooms.set(client.matchId, new Set());
    rooms.get(client.matchId).add(client);
  }

  function leave(client) {
    const room = rooms.get(client.matchId);
    if (!room) return;
    room.delete(client);
    if (room.size === 0) rooms.delete(client.matchId);
  }

  function send(client, data) {
    const { ws } = client;
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      ws.terminate();
      return;
    }
    ws.send(data);
  }

  // Balls go out strictly in seq order with no duplicates.
  // Other message types (commentary, chat, ...) are always passed through.
  function deliver(client, msg) {
    if (msg.seq !== undefined && msg.kind === 'ball') {
      if (client.lastSeq !== null && msg.seq <= client.lastSeq) return;
      client.lastSeq = msg.seq;
    }
    send(client, msg.data);
  }

  // Called for every published event. Serialised ONCE, then fanned out.
  function broadcast(matchId, payload) {
    const room = rooms.get(matchId);
    if (!room || room.size === 0) return;
    const msg = { kind: payload.type, seq: payload.seq, data: JSON.stringify(payload) };
    for (const client of room) {
      if (client.replaying) client.buffer.push(msg);
      else deliver(client, msg);
    }
  }

  const onBall = (ball) => broadcast(ball.matchId, ball);
  const onEvent = (evt) => broadcast(evt.matchId, evt);
  bus.on('ball', onBall);
  bus.on('event', onEvent);

  async function onConnection(ws, matchId, since) {
    const client = {
      ws,
      matchId,
      lastSeq: since, // null = live only, no replay
      replaying: since !== null,
      buffer: [],
      alive: true,
    };
    ws.on('pong', () => {
      client.alive = true;
    });
    ws.on('close', () => leave(client));
    ws.on('error', () => leave(client));
    // Fans only listen on this socket; chat and predictions go through REST.
    ws.on('message', () => {});

    join(client); // step 1: subscribe first (buffering while replaying)
    if (since === null) return;

    try {
      const missed = await fetchBallsSince(matchId, since); // step 2
      for (const ball of missed) {
        if (ws.readyState !== WebSocket.OPEN) return;
        deliver(client, { kind: 'ball', seq: ball.seq, data: JSON.stringify(ball) });
      }
      // step 3 + 4: this loop is synchronous, so no new event can slip in
      // between flushing the buffer and switching the socket to live.
      for (const msg of client.buffer) deliver(client, msg);
      client.buffer = [];
      client.replaying = false;
    } catch (err) {
      console.error('[ws] replay failed', err.message);
      ws.close(1011, 'replay failed');
    }
  }

  server.on('upgrade', async (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== path) return rejectUpgrade(socket, 404, 'Not Found');

    const matchId = url.searchParams.get('matchId');
    const sinceRaw = url.searchParams.get('since');
    if (!matchId) return rejectUpgrade(socket, 400, 'Bad Request');
    if (sinceRaw !== null && sinceRaw !== '' && !/^\d+$/.test(sinceRaw)) {
      return rejectUpgrade(socket, 400, 'Bad Request');
    }
    try {
      if (!(await matchExists(matchId))) return rejectUpgrade(socket, 404, 'Not Found');
    } catch {
      return rejectUpgrade(socket, 503, 'Service Unavailable');
    }
    const since = sinceRaw === null || sinceRaw === '' ? null : Number(sinceRaw);
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, matchId, since));
  });

  // Drop sockets that stopped answering pings (dead mobile connections).
  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const client of room) {
        if (!client.alive) {
          client.ws.terminate();
          leave(client);
          continue;
        }
        client.alive = false;
        client.ws.ping();
      }
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();

  return {
    clientCount(matchId) {
      return rooms.get(matchId)?.size ?? 0;
    },
    close() {
      clearInterval(heartbeat);
      bus.off('ball', onBall);
      bus.off('event', onEvent);
      for (const room of rooms.values()) for (const c of room) c.ws.terminate();
      rooms.clear();
      wss.close();
    },
  };
}
