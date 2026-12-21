import { Router } from 'express';
import { signToken } from '../auth/tokens.js';
import { checkPassword, createFan, findUserByEmail, publicUser } from '../auth/users.js';

export const authRouter = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function readCredentials(body) {
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  return { email, password, name };
}

authRouter.post('/signup', async (req, res) => {
  const { email, password, name } = readCredentials(req.body);
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'A valid email is required' });
  }
  if (password.length < 8 || password.length > 72) {
    // bcrypt only uses the first 72 bytes, so longer passwords are refused.
    return res.status(400).json({ error: 'Password must be 8 to 72 characters' });
  }
  if (!name || name.length > 60) {
    return res.status(400).json({ error: 'Name is required (max 60 characters)' });
  }
  try {
    const user = await createFan({ email, password, name });
    return res.status(201).json({ token: signToken(user), user: publicUser(user) });
  } catch (err) {
    if (err.code === '23505') {
      // Unique violation on lower(email). Checked by the DB, so no race.
      return res.status(409).json({ error: 'Email already registered' });
    }
    throw err;
  }
});

authRouter.post('/login', async (req, res) => {
  const { email, password } = readCredentials(req.body);
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }
  const user = await findUserByEmail(email);
  // Same message for "no such user" and "wrong password": no account probing.
  if (!user || !(await checkPassword(user, password))) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }
  return res.json({ token: signToken(user), user: publicUser(user) });
});
