import { readFile } from 'node:fs/promises';
import { pool } from './pool.js';

// Two instances that boot together would both run CREATE TABLE IF NOT EXISTS
// at once and can deadlock in Postgres' catalog. A transaction-level
// advisory lock makes them take turns: the second waits, then finds every
// table already there.
export async function migrate() {
  const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(7031, hashtext('migrate'))");
    await client.query(sql);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
