# Krikbuzz Live

Real-time cricket match centre with AI, built for AccioJob's India AI Open (Round 2, Full Stack Build track).

> Work in progress. Full README (feature status, test logins, AI usage log) lands on day 27.

## Stack

- `client/`: React + Vite, mobile-first
- `server/`: Node + Express, plain WebSocket (`ws`), Postgres
- One origin: the server serves the built client, `/api/*` and `/ws` on one port

## Run locally

Requires Node 22.9+ and Postgres (or Docker).

```bash
cp .env.example .env          # then fill in JWT_SECRET and ADMIN_PASSWORD
docker compose up -d          # local Postgres on :5433 (skip if you have your own)
npm install
npm run dev                   # server on :4000, client on :5173
```

Open http://localhost:5173. AI is optional: with `LLM_API_KEY` empty, commentary uses templates, moderation uses the blocklist and Ask the match uses rule-based answers. Add a Gemini key from https://aistudio.google.com/apikey to turn the LLM on. Tests: `npm test`. Realtime check: `node scripts/ws-check.js http://localhost:4000 50 15`.

Production: `npm run build && npm start`, then everything is on http://localhost:4000.

Contract smoke test against any copy: `npm run smoke -- http://localhost:4000` (or the live link).

## Deploy

One Docker image (`Dockerfile`) serves the client, `/api` and `/ws`. `railway.json` configures Railway: Dockerfile build, health check on `/api/health`, restart on failure. Set `DATABASE_URL`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `NODE_ENV=production` on the host. Only one process runs the simulator at a time (Postgres advisory lock), so rolling deploys never bowl two balls at once.
