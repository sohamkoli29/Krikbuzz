// Makes sure only ONE process runs the simulator for a match, even when two
// copies of the server are up at once (a rolling deploy, or 2 hub instances
// for G1). Uses a Postgres session advisory lock: it belongs to one DB
// connection and is released automatically if that connection or process dies.
import { pool } from '../db/pool.js';

const LOCK_NAMESPACE = 7031; // arbitrary constant: "krikbuzz simulator"

export function runAsLeader({ name, onAcquire, onLose, retryMs = 2000 }) {
  let client = null;
  let stopped = false;
  let timer = null;

  async function tryAcquire() {
    if (stopped) return;
    try {
      client = await pool.connect();
      // hashtext turns the match id into an int key for the lock.
      const { rows } = await client.query(
        'SELECT pg_try_advisory_lock($1, hashtext($2)) AS ok',
        [LOCK_NAMESPACE, name],
      );
      if (!rows[0].ok) {
        client.release();
        client = null;
        timer = setTimeout(tryAcquire, retryMs);
        return;
      }
      // We hold the lock as long as this connection lives.
      client.on('error', lose);
      console.log(`[leader] acquired simulator lock for "${name}"`);
      await onAcquire();
    } catch (err) {
      console.error('[leader] lock attempt failed', err.message);
      lose();
    }
  }

  function lose() {
    if (client) {
      client.removeAllListeners('error');
      client.release(true); // destroy the connection: Postgres frees the lock
      client = null;
      onLose?.();
    }
    if (!stopped) timer = setTimeout(tryAcquire, retryMs);
  }

  tryAcquire();

  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      if (client) {
        await client.query('SELECT pg_advisory_unlock_all()').catch(() => {});
        client.release();
        client = null;
      }
    },
  };
}
