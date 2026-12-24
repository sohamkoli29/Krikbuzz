// Event bridge between server instances (G1).
//
// Every WebSocket message (ball, over, innings, leaderboard, chat,
// commentary, summary) goes through bridge.publish().
//
// - No REDIS_URL: publish() emits straight onto the in-process bus.
//   One instance, exactly as before.
// - With REDIS_URL: publish() sends the event to a Redis channel, and every
//   instance (the sender included) re-emits what it receives onto its local
//   bus, where its hub fans it out to its own sockets. So a ball bowled on
//   instance A reaches fans on A and B the same way, and a chat message sent
//   to B reaches fans on A.
//
// Order: Redis delivers the messages of one publishing connection in the
// order they were sent. Balls only come from the simulator leader, so they
// arrive in seq order. If a message is ever lost (a subscriber reconnect),
// the hub notices the seq gap and fills it from Postgres (see ws/hub.js).
import { createClient } from 'redis';

const CHANNEL = 'krikbuzz:events';

export async function createBridge({ bus, redisUrl, channel = CHANNEL, log = console }) {
  const emitLocal = (evt) => bus.emit(evt.type === 'ball' ? 'ball' : 'event', evt);

  if (!redisUrl) {
    return { mode: 'local', publish: emitLocal, redis: null, close: async () => {} };
  }

  const pub = createClient({ url: redisUrl });
  const sub = pub.duplicate();
  for (const [name, c] of [['pub', pub], ['sub', sub]]) {
    c.on('error', (err) => log.error(`[redis:${name}]`, err.message));
  }
  await pub.connect();
  await sub.connect();
  await sub.subscribe(channel, (raw) => {
    try {
      emitLocal(JSON.parse(raw));
    } catch (err) {
      log.error('[redis] bad message', err.message);
    }
  });

  return {
    mode: 'redis',
    redis: pub,
    publish(evt) {
      // Serialised once here; each instance parses it once and its hub
      // serialises once more for all of its sockets.
      pub.publish(channel, JSON.stringify(evt)).catch((err) => log.error('[redis] publish failed', err.message));
    },
    async close() {
      await sub.quit().catch(() => {});
      await pub.quit().catch(() => {});
    },
  };
}
