import { readFile } from 'node:fs/promises';
import { pool } from './pool.js';

export async function migrate() {
  const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  await pool.query(sql);
}
