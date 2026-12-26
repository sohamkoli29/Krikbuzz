import { describe, expect, it } from 'vitest';
import { createRateLimiter } from '../src/chat/rateLimit.js';
import { checkBlocklist } from '../src/chat/moderation.js';

describe('sliding window rate limit (5 per 10 s)', () => {
  function setup() {
    let t = 0;
    const rl = createRateLimiter({ limit: 5, windowMs: 10_000, now: () => t });
    return { rl, advance: (ms) => { t += ms; } };
  }

  it('allows 5, refuses the 6th with the wait time', () => {
    const { rl, advance } = setup();
    for (let i = 0; i < 5; i += 1) {
      expect(rl.check('u1').allowed).toBe(true);
      advance(1000);
    }
    const r = rl.check('u1'); // t = 5000, oldest at 0
    expect(r.allowed).toBe(false);
    expect(r.retryAfterMs).toBe(5000);
  });

  it('frees a slot exactly when the oldest message leaves the window', () => {
    const { rl, advance } = setup();
    for (let i = 0; i < 5; i += 1) rl.check('u1');
    advance(9999);
    expect(rl.check('u1').allowed).toBe(false);
    advance(1);
    expect(rl.check('u1').allowed).toBe(true);
  });

  it('has no burst at a window edge (unlike a fixed window)', () => {
    const { rl, advance } = setup();
    advance(9900);
    for (let i = 0; i < 5; i += 1) rl.check('u1');
    advance(200); // a fixed 10 s window would have reset here
    expect(rl.check('u1').allowed).toBe(false);
  });

  it('counts each user separately and sweeps idle users', () => {
    const { rl, advance } = setup();
    for (let i = 0; i < 5; i += 1) rl.check('u1');
    expect(rl.check('u2').allowed).toBe(true);
    advance(10_000);
    rl.sweep();
    expect(rl.size()).toBe(0);
  });
});

describe('blocklist moderation', () => {
  const blocked = (t) => !checkBlocklist(t).allowed;

  it('blocks abuse, including common disguises', () => {
    for (const t of ['you are a bitch', 'FUCK this bowler', 'f.u.c.k', 'f u c k off', 'fuuuuck', 'sh1t shot', 'chutiya umpire', 'go die', 'B C kya khel raha', 'shit!', 'what a bitch!!', 'kill you!']) {
      expect(blocked(t), t).toBe(true);
    }
  });

  it('allows normal cricket chat and innocent words containing bad ones', () => {
    for (const t of ['What a shot!', 'Scunthorpe fan here', 'assassin of a bowler', 'class batting', 'Kohli 100* lol', 'shitake mushrooms', 'a b de villiers style']) {
      expect(blocked(t), t).toBe(false);
    }
  });
});
