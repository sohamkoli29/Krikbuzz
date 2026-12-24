import bcrypt from 'bcryptjs';
import { pool } from '../db/pool.js';

const BCRYPT_COST = 10;

export function publicUser(row) {
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}

export async function findUserByEmail(email) {
  const { rows } = await pool.query('SELECT * FROM users WHERE lower(email) = lower($1)', [email]);
  return rows[0] || null;
}

// Signup always creates a fan. The role is never read from the request body.
export async function createFan({ email, password, name }) {
  const hash = await bcrypt.hash(password, BCRYPT_COST);
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, 'fan') RETURNING *`,
    [email, hash, name],
  );
  return rows[0];
}

export function checkPassword(user, password) {
  return bcrypt.compare(password, user.password_hash);
}

// Create the admin from env on boot, or reset its password if env changed.
export async function ensureAdmin({ email, password, name }) {
  if (!email || !password) {
    console.warn('[auth] ADMIN_EMAIL / ADMIN_PASSWORD not set, no admin account');
    return;
  }
  const hash = await bcrypt.hash(password, BCRYPT_COST);
  const existing = await findUserByEmail(email);
  if (existing) {
    await pool.query(`UPDATE users SET password_hash = $1, role = 'admin' WHERE id = $2`, [hash, existing.id]);
  } else {
    await pool.query(
      `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, 'admin')`,
      [email, hash, name],
    );
  }
}

// Shared demo fan for reviewers, created from env on boot. It is always a
// plain fan: if the email is the admin's, it is skipped, because the
// password is shown publicly on the sign-in sheet.
export async function ensureDemoFan({ email, password, name }, adminEmail) {
  if (!email || !password) return false;
  if (email === adminEmail) {
    console.warn('[auth] DEMO_EMAIL is the admin email, demo account skipped');
    return false;
  }
  const hash = await bcrypt.hash(password, BCRYPT_COST);
  const existing = await findUserByEmail(email);
  if (existing) {
    await pool.query(`UPDATE users SET password_hash = $1, role = 'fan' WHERE id = $2`, [hash, existing.id]);
  } else {
    await pool.query(`INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, 'fan')`, [email, hash, name]);
  }
  return true;
}
