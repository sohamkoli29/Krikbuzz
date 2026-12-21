import jwt from 'jsonwebtoken';
import { config } from '../config.js';

// The token carries only the user id and role. The role is signed, so a
// client cannot promote itself to admin by editing the token.
export function signToken(user) {
  return jwt.sign({ sub: String(user.id), role: user.role }, config.jwtSecret, {
    algorithm: 'HS256',
    expiresIn: config.jwtExpiresIn,
  });
}

export function verifyToken(token) {
  // Pinning the algorithm blocks "alg: none" and algorithm-swap tricks.
  return jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
}
