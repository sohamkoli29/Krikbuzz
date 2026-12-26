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

export function createHub({ server, path = '/ws', matchExists, fetchBallsSince, currentSeq, bus }) {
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
    if (msg.kind === 'ball') {
      if (client.lastSeq !== null && msg.seq <= client.lastSeq) return;
      if (client.lastSeq !== null && msg.seq > client.lastSeq + 1) {
        // A gap: a ball never reached this instance (e.g. a Redis message
        // lost while its subscriber reconnected). Hold this one back and
        // fetch the missing balls from Postgres first.
        client.buffer.push(msg);
        catchUp(client);
        return;
      }
      client.lastSeq = msg.seq;
    }
    send(client, msg.data);
  }

  // Replay from Postgres, then flush what arrived meanwhile.
  // Used on connect (since=N) and whenever a live ball shows a seq gap.
  async function catchUp(client) {
    if (client.catchingUp) return;
    client.catchingUp = true;
    client.replaying = true; // live messages go to client.buffer for now
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const missed = await fetchBallsSince(client.matchId, client.lastSeq);
        for (const ball of missed) {
          if (client.ws.readyState !== WebSocket.OPEN) return;
          if (ball.seq <= client.lastSeq) continue;
          client.lastSeq = ball.seq;
          send(client, JSON.stringify(ball));
        }
        // Synchronous flush: nothing can slip in between this loop and
        // switching the socket back to live.
        const buf = client.buffer;
        client.buffer = [];
        const gapAt = buf.findIndex((m) => m.kind === 'ball' && m.seq > client.lastSeq + 1);
        const ready = gapAt === -1 ? buf : buf.slice(0, gapAt);
        for (const m of ready) {
          if (m.kind === 'ball') {
            if (m.seq <= client.lastSeq) continue;
            client.lastSeq = m.seq;
          }
          send(client, m.data);
        }
        if (gapAt === -1) {
          client.replaying = false;
          return;
        }
        client.buffer = buf.slice(gapAt); // still a gap: fetch again
      }
      // The gap is not in the DB either (pruned): accept it rather than stall.
      const rest = client.buffer;
      client.buffer = [];
      client.replaying = false;
      for (const m of rest) {
        if (m.kind === 'ball') {
          if (m.seq <= client.lastSeq) continue;
          client.lastSeq = m.seq;
        }
        send(client, m.data);
      }
    } catch (err) {
      console.error('[ws] replay failed', err.message);
      client.ws.close(1011, 'replay failed');
    } finally {
      client.catchingUp = false;
    }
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
      catchingUp: false,
      alive: true,
      ai: false, // wants AI commentary (see the prefs message below)
    };
    ws.on('pong', () => {
      client.alive = true;
    });
    ws.on('close', () => leave(client));
    ws.on('error', () => leave(client));
    // Chat and predictions go through REST. The one message a fan sends here
    // is a preference: { "type": "prefs", "aiCommentary": true } turns on AI
    // commentary lines (off by default; they cost LLM quota). Anything else
    // is ignored.
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw);
        if (msg?.type === 'prefs') client.ai = msg.aiCommentary === true;
      } catch {
        /* not JSON: ignore */
      }
    });

    join(client); // step 1: subscribe first (buffering while replaying)
    if (since === null) return;
    // A since beyond the newest ball (a client from before a DB reset, or a
    // made-up number) would make every future ball look like a duplicate,
    // so the socket would stay silent forever. Treat it as "live from now".
    if (currentSeq) {
      try {
        const latest = await currentSeq(matchId);
        if (client.lastSeq > latest) client.lastSeq = latest;
      } catch {
        /* the replay below reports DB trouble */
      }
    }
    await catchUp(client); // steps 2-4
  }

  server.on('upgrade', async (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== path) return rejectUpgrade(socket, 404, 'Not Found');

    const matchId = url.searchParams.get('matchId');
    const sinceRaw = url.searchParams.get('since');
    if (!matchId) return rejectUpgrade(socket, 400, 'Bad Request');
    if (sinceRaw !== null && sinceRaw !== '' && !(/^\d+$/.test(sinceRaw) && Number.isSafeInteger(Number(sinceRaw)))) {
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
    // Fans of this match who switched AI commentary on.
    aiCount(matchId) {
      let n = 0;
      for (const c of rooms.get(matchId) ?? []) if (c.ai) n += 1;
      return n;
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
