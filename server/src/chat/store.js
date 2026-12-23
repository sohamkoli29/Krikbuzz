import { pool } from '../db/pool.js';

function toMessage(r) {
  return {
    type: 'chat',
    matchId: r.match_id,
    id: Number(r.id),
    user: { id: r.user_id, name: r.name },
    text: r.text,
    ts: r.created_at.toISOString(),
  };
}

export async function saveMessage({ matchId, userId, text }) {
  // Insert and read the author's name in one round trip.
  const { rows } = await pool.query(
    `WITH m AS (
       INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3) RETURNING *
     )
     SELECT m.*, u.name FROM m JOIN users u ON u.id = m.user_id`,
    [matchId, userId, text],
  );
  return toMessage(rows[0]);
}

// Most recent messages, returned oldest first (the order a chat shows them).
export async function recentMessages(matchId, limit = 50) {
  const { rows } = await pool.query(
    `SELECT m.*, u.name FROM chat_messages m JOIN users u ON u.id = m.user_id
     WHERE m.match_id = $1 ORDER BY m.id DESC LIMIT $2`,
    [matchId, limit],
  );
  return rows.reverse().map(toMessage);
}
