import { pool } from '../db/pool.js';

export async function saveSubscription({ endpoint, p256dh, auth, matchId }) {
  await pool.query(
    `INSERT INTO push_subscriptions (endpoint, p256dh, auth, match_id) VALUES ($1, $2, $3, $4)
     ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, match_id = EXCLUDED.match_id`,
    [endpoint, p256dh, auth, matchId],
  );
}

export async function removeSubscription(endpoint) {
  await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
}

export async function listSubscriptions(matchId) {
  const { rows } = await pool.query('SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE match_id = $1', [matchId]);
  return rows;
}
