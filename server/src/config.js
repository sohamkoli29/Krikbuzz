// All configuration comes from environment variables (see .env.example).
// Nothing secret is hard-coded here.
import crypto from 'node:crypto';

const env = process.env;
const isProd = env.NODE_ENV === 'production';

function int(name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) throw new Error(`${name} must be an integer, got "${raw}"`);
  return n;
}

let jwtSecret = env.JWT_SECRET;
if (!jwtSecret) {
  if (isProd) throw new Error('JWT_SECRET is required in production');
  // Dev only: random per boot, so tokens stop working after a restart.
  jwtSecret = crypto.randomBytes(32).toString('hex');
  console.warn('[config] JWT_SECRET not set, using a random dev secret');
}

export const config = {
  // LLM: any OpenAI-compatible chat API. Empty key = AI off, template / rule fallbacks only.
  llm: {
    baseUrl: (env.LLM_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/$/, ''),
    apiKey: env.LLM_API_KEY || '',
    // Gemini 2.5 now only works for keys that used it before; new keys get 404.
    model: env.LLM_MODEL || 'gemini-3.5-flash-lite',
    // Gemini 3.x can't switch thinking off; 'low' is the cheapest/fastest level.
    reasoningEffort: env.LLM_REASONING_EFFORT ?? 'low',
    // Extra max_tokens for hidden thinking on reasoning models (added to every call).
    thinkingTokens: int('LLM_THINKING_TOKENS', 1024),
    dailyLimit: int('LLM_DAILY_LIMIT', 900),
    commentaryPerMinute: int('LLM_COMMENTARY_PER_MIN', 8),
  },
  isProd,
  port: int('PORT', 4000),
  databaseUrl: env.DATABASE_URL || 'postgres://krikbuzz:krikbuzz@localhost:5433/krikbuzz',
  databaseSsl: env.DATABASE_SSL === 'true',
  jwtSecret,
  jwtExpiresIn: env.JWT_EXPIRES_IN || '7d',
  admin: {
    email: env.ADMIN_EMAIL?.trim().toLowerCase() || null,
    password: env.ADMIN_PASSWORD || null,
    name: env.ADMIN_NAME || 'Match Admin',
  },
  // Optional shared fan account for reviewers. Its email and password are
  // shown on the sign-in sheet on purpose, so it must never be an admin.
  // G1: set to share live events and rate limits across instances.
  redisUrl: env.REDIS_URL || null,
  // Bonus: wicket push alerts. Generate with: npx web-push generate-vapid-keys
  vapid: {
    publicKey: env.VAPID_PUBLIC_KEY || null,
    privateKey: env.VAPID_PRIVATE_KEY || null,
    subject: env.VAPID_SUBJECT || 'mailto:admin@example.com',
  },
  demo: {
    email: env.DEMO_EMAIL?.trim().toLowerCase() || null,
    password: env.DEMO_PASSWORD || null,
    name: env.DEMO_NAME || 'Demo Fan',
  },
  sim: {
    enabled: env.RUN_SIMULATOR !== 'false',
    // Clamp to the contract: never slower than one ball every 3 s.
    tickMs: Math.min(Math.max(int('SIM_TICK_MS', 2000), 250), 3000),
    oversPerInnings: Math.min(Math.max(int('SIM_OVERS_PER_INNINGS', 3), 1), 20),
    // Old match cycles to keep in the DB (each cycle is ~40 balls).
    keepCycles: Math.max(int('SIM_KEEP_CYCLES', 200), 5),
  },
};
