// Makes sure only ONE process runs the simulator for a match, even when two
// copies of the server are up at once (a rolling deploy, or 2 hub instances
// for G1). Uses a Postgres session advisory lock: it belongs to one DB
// connection and is released automatically if that connection or process dies.
import { pool } from '../db/pool.js';

const LOCK_NAMESPACE = 7031; // arbitrary constant: "krikbuzz simulator"

export function runAsLeader({ name, onAcquire, onLose, retryMs = 2000, checkMs = 10_000 }) {
  let client = null;
  let stopped = false;
  let timer = null;
  let check = null;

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
      // A connection that dies quietly (network drop, DB failover) may never
      // emit 'error', yet Postgres has already freed the lock, so another
      // instance could start bowling too. A cheap query every few seconds
      // notices that and stops our simulator.
      const held = client;
      check = setInterval(() => {
        held.query('SELECT 1').catch(() => { if (client === held) lose(); });
      }, checkMs);
      check.unref();
      console.log(`[leader] acquired simulator lock for "${name}"`);
      await onAcquire();
    } catch (err) {
      console.error('[leader] lock attempt failed', err.message);
      lose();
    }
  }

  function lose() {
    clearInterval(check);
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
      clearInterval(check);
      if (client) {
        await client.query('SELECT pg_advisory_unlock_all()').catch(() => {});
        client.release();
        client = null;
      }
    },
  };
}
