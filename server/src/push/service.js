// Wicket alerts with the Web Push standard (bonus).
//
// - The browser makes a subscription (an endpoint URL at its push service
//   plus two keys) using our VAPID public key; the client POSTs it to us.
// - When the simulator stores a wicket, the leader instance sends a small
//   encrypted message to every subscription of that match. The browser's
//   service worker shows it as a notification, even with the tab closed.
// - Fire-and-forget after the ball is published: the feed never waits.
// - TTL 60 s: a wicket alert that arrives an hour late is noise, so the push
//   service may drop it instead of delivering it when the phone wakes.
// - 404 / 410 from the push service = the fan unsubscribed or the browser
//   dropped it, so we delete that row.
import * as webpush from 'web-push';

// We only ever POST to real browser push services. The endpoint comes from
// the client, so without this check anyone could make our server send
// requests to any URL (SSRF).
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
  /^web\.push\.apple\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
];

export function isPushEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && PUSH_HOSTS.some((re) => re.test(url.hostname));
  } catch {
    return false;
  }
}

export function wicketPayload(ball) {
  const s = ball.score;
  return JSON.stringify({
    title: `Wicket! ${ball.wicket.playerOut} is out`,
    body: `${ball.wicket.kind}, bowled by ${ball.bowler}. ${ball.battingTeam} ${s.runs}/${s.wickets} (${s.overs} ov)`,
    tag: `wicket-${ball.matchId}-${ball.seq}`,
    url: '/',
  });
}

export function createPush({ vapid, store, sender = webpush, log = console, batch = 20 }) {
  const enabled = Boolean(vapid.publicKey && vapid.privateKey);
  if (enabled) sender.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

  async function sendAll(matchId, payload) {
    const subs = await store.list(matchId);
    let sent = 0;
    for (let i = 0; i < subs.length; i += batch) {
      await Promise.all(
        subs.slice(i, i + batch).map(async (sub) => {
          try {
            await sender.sendNotification(
              { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
              payload,
              { TTL: 60, urgency: 'high' },
            );
            sent += 1;
          } catch (err) {
            if (err.statusCode === 404 || err.statusCode === 410) await store.remove(sub.endpoint);
            else log.warn?.('[push] send failed', err.statusCode ?? err.message);
          }
        }),
      );
    }
    return sent;
  }

  return {
    enabled,
    publicKey: vapid.publicKey ?? null,
    onBall(ball) {
      if (!enabled || !ball.wicket) return;
      sendAll(ball.matchId, wicketPayload(ball)).catch((err) => log.error('[push] failed', err.message));
    },
    sendAll,
  };
}
