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

Open http://localhost:5173. Tests: `npm test`. Realtime check: `node scripts/ws-check.js http://localhost:4000 50 15`.

Production: `npm run build && npm start`, then everything is on http://localhost:4000.
