# Krikbuzz Live

A real-time cricket match centre with AI, built for AccioJob's India AI Open (Round 2, Full Stack Build track).

**Live:** https://krikbuzzserver-production-b53a593e.up.railway.app

A simulated limited-overs match (short 3-over innings, so a whole match takes about 3 minutes) plays forever, one ball every 2 seconds. Fans watch the scoreboard and ball-by-ball feed update live over a WebSocket, predict the runs in the next over, chat, and ask questions about the match that are answered only from the stored balls.

How it's built, and why: [ARCHITECTURE.md](ARCHITECTURE.md).

![Phone: the scoreboard, a four lighting up the board, the prediction slip and Ask the scorer](docs/screens/phone.png)

![Desktop: scoreboard, wagon wheel and runs per over, ball-by-ball feed, predictions and honours board](docs/screens/desktop.png)

## Test logins

| Who | How |
| --- | --- |
| Fan | Click **Sign in** on the live site. The sign-in sheet shows a shared demo fan login under "Reviewing? Use the demo account", with a **Sign in as demo fan** button. Or sign up with any email: every new account is a fan. |
| Admin | Created from `ADMIN_EMAIL` / `ADMIN_PASSWORD` on the server, and the only role that may call `POST /api/matches/demo/simulate` (pause, resume, speed, bowl one ball). The admin login is not published, because an admin can pause the live match for every viewer. To see the role check, call `/simulate` as the demo fan: the server answers `403 Forbidden`. Run it locally with your own `ADMIN_PASSWORD` to try the admin side. |

The demo fan is always a plain fan. If `DEMO_EMAIL` is the admin's email, the server refuses to create it, because its password is shown publicly.

## Feature status

| Module | Status | Notes |
| --- | --- | --- |
| M1 Auth | Done | bcrypt, JWT (HS256 pinned), role in the signed token, signup is always `fan`, admin-only route checked on the server (403). |
| M2 Simulator + balls API | Done | One ball every 2 s (config 250 ms to 3 s), atomic integer `seq`, `GET /balls?since=` replay, Postgres leader lock so only one process bowls. |
| M3 Realtime | Done | Plain `ws` hub. Subscribe first, replay `seq > since` from Postgres, flush the buffer with seq dedupe. Client backoff with jitter, dead-socket watchdog. |
| M4 Predictions | Done | Locked server-side the moment the over's first ball is stored, one per fan per over (UNIQUE), scored inside the ball's transaction, leaderboard pushed over `/ws`. |
| M5 Chat | Done | 5 messages per 10 s sliding window (429), blocklist plus AI moderation (422), messages pushed over `/ws`. |
| M6 AI | Done | Commentary, moderation and Ask the match. Ask uses code-computed facts plus a post-check on every number and player name, with rule-based fallback. AI never blocks a ball. |
| M7 UI | Done | Mobile-first React + Motion, hand-written SVG wagon wheel, reduced motion, loading / empty / error / offline states, keyboard tabs, screen-reader ball announcements. |
| G1 Scale-out | Done, tested locally | Redis pub/sub bridge across instances, shared Redis rate limit, cross-instance presence, seq-gap fill from Postgres. Checked with 2 local instances (`scale-check`). The live deploy runs one instance with no `REDIS_URL`. |
| G2 Innings summary | Done | Code computes the headline and 3 highlights; the AI may only reword the headline, which passes the same grounding check. Pushed as `type: "summary"`. |
| Bonus: PWA | Done | Service worker caches the app shell; offline view shows the last saved score, clearly marked "not the live score". |
| Bonus: voice Ask | Done, untested on a real mic | Web Speech API (en-IN). Hidden where the browser lacks it. |
| Bonus: wicket push | Done, off on the live site | Web Push with VAPID; only real push-service endpoints are accepted (no SSRF). Needs `VAPID_*` set. Real delivery not tested. |

## API contract

Kept exactly as the problem statement gives it. Choices where it left room:

- `GET /api/matches` and `GET /api/matches/:id/leaderboard` return plain arrays. Signup is `201`, login `200`.
- Ball `over` is 0-based (`over: 2` is the 3rd over); predictions use the same numbering. `innings` and `over` may be sent as numbers or digit strings.
- "3 for the next one" is read as the **adjacent bucket**: `0-5` ↔ `6-10` ↔ `11+`. `0-5` and `11+` are two apart and score 0.
- Prediction errors: `409` with `code` `LOCKED` (the over has started; the response says which over is open), `DUPLICATE` or `NOT_STARTED`.
- `/ws?matchId=demo` without `since` is live only. With `since=N` it replays every ball after `N` first. A `since` ahead of the match means "live from now".
- `POST /simulate` with no body bowls one ball; `{ "action": "pause" | "resume" | "speed", "tickMs" }` controls the simulator.
- Additive fields only: `GET /api/matches` also returns `predictionOpen` and `oversPerInnings`; `POST /ask` also returns `source` (`ai`, `rules` or `refusal`).
- Extra routes: `GET /api/matches/:id/summaries`, `GET /api/matches/:id/predictions/mine`, `GET /api/demo-account`, `/api/push/*`.

## Run it locally

Needs Node 22.9+ and Docker (for Postgres; Redis is optional). Commands work in PowerShell, cmd and bash.

```bash
copy .env.example .env        # bash: cp .env.example .env
# edit .env: set JWT_SECRET, and ADMIN_PASSWORD / DEMO_PASSWORD if you want those accounts
docker compose up -d          # Postgres on :5433, Redis on :6379
npm install
npm run dev                   # API + WebSocket on :4000, Vite on :5173
```

Open http://localhost:5173. The schema is created on boot, and the simulator starts on its own.

Production build on one port: `npm run build` then `npm start`, and open http://localhost:4000.

### Environment

Every variable is listed and explained in [.env.example](.env.example). No secret is in the code: the server reads them all from the environment.

| Variable | Needed? | What it does |
| --- | --- | --- |
| `DATABASE_URL`, `DATABASE_SSL` | yes | Postgres connection. |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | yes in production | Token signing. The server refuses to start in production without a secret. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | optional | Admin account, created or reset on boot. |
| `DEMO_EMAIL`, `DEMO_PASSWORD`, `DEMO_NAME` | optional | Shared reviewer fan login, shown on the sign-in sheet. |
| `RUN_SIMULATOR`, `SIM_TICK_MS`, `SIM_OVERS_PER_INNINGS`, `SIM_KEEP_CYCLES` | optional | Simulator speed, innings length and how many old matches to keep. |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_REASONING_EFFORT`, `LLM_THINKING_TOKENS` | optional | Any OpenAI-compatible API (Gemini by default). With no key, every AI feature uses its code fallback. |
| `LLM_DAILY_LIMIT`, `LLM_COMMENTARY_PER_MIN` | optional | Call budget, so the free tier is never exceeded. |
| `REDIS_URL` | optional | Turns on G1 scale-out. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | optional | Wicket push alerts. Generate with `npx web-push generate-vapid-keys`. |

## Tests and checks

| Command | What it checks |
| --- | --- |
| `npm test` | 95 unit and contract tests (vitest + supertest): scoreboard maths, engine, prediction rules, locking, rate limit, moderation, the grounding guard against a lying fake LLM, hub replay and gap fill. Set `TEST_DATABASE_URL` to also run the real-Postgres tests (lock races, replaying 3 whole matches), and `TEST_REDIS_URL` for the Redis ones. |
| `npm run smoke -- <url>` | 27 contract checks against any running copy, including the live link. |
| `npm run ws-check -- <url> 50 30` | 50 WebSocket clients for 30 s: every ball, in order, no gaps or duplicates, latency percentiles, then a reconnect replay. |
| `npm run scale-check -- <urlA> <urlB>` | Two instances behind one Redis: same balls on both, cross-instance chat and rate limit, replay after a drop. |

Results on the live site (27 Dec): 27/27 smoke checks pass. 50 clients for 30 s through a proxy got 762 deliveries each in order with no gaps; latency p50 156 ms, p95 181 ms, max 1,143 ms. Reconnect replay returned exactly the missed balls. Locally, two instances with Redis passed every scale check, and a forced leader failover lost no seq.

## Deploy

One Docker image (`Dockerfile`) serves the built client, `/api` and `/ws` on one port. `railway.json` sets the Dockerfile build, a health check on `/api/health` and restart on failure. On the host set `DATABASE_URL`, `JWT_SECRET`, `NODE_ENV=production` and the optional variables above. During a rolling deploy the new copy waits for the simulator lock until the old one shuts down, then resumes the match from the saved state.

## AI usage log

I used Claude (Anthropic) as a pair programmer throughout. It wrote most of the code from my brief; I set the architecture, made the product and contract decisions below, and reviewed and tested each piece.

- 21 Dec: Claude generated the first backend (schema, auth, simulator engine, ball store, WebSocket hub with subscribe-then-replay) and its tests, and ran them plus a 50-client check against a real Postgres. My decisions: the stack and the subscribe-then-replay design, keeping the brief out of the public repo, 0-based overs, live-only `/ws` without `since`, and 201 on signup.
- 22 Dec: Claude wrote the deploy setup (multi-stage Dockerfile, Railway config), a Postgres advisory lock so only one instance runs the simulator during rolling deploys, hourly pruning and a contract smoke test, then tested a two-instance handover. My decisions: Railway, deploying from `main`, keeping 200 match cycles.
- 23 Dec: Claude wrote predictions (open-over rule, shared-row-lock locking, unique-constraint dedupe, scoring inside the ball's transaction), the leaderboard push, and chat with a sliding-window limit and blocklist moderation, plus a real-Postgres test that replays 3 matches and races the lock. My decisions: adjacent-bucket scoring, void for overs that never happen, rate limit before moderation, 409 codes for locked or duplicate predictions.
- 24 Dec: Claude wrote the LLM client with timeouts and a budget, async commentary with a template fallback, a second AI moderation layer, and Ask the match (code-computed facts, a number and name post-check, rule fallback, refusals), tested with a fake LLM that lies on purpose. My decisions: Gemini Flash-Lite, fail-open moderation, AI commentary only while fans are watching, refusing out-of-scope questions before the LLM.
- 25 Dec: Claude built the React match centre with Motion and hand-written SVG, and the client reconnect logic (lastSeq dedupe, backoff with jitter, retry on online). I checked it by restarting the server under a live browser: no duplicate balls. I decided the UI never decides locking or points; it only shows what the server says.
- 26 Dec: Claude designed and wrote the Redis bridge, the Lua sliding-window limiter, hub gap fill, the grounded innings summary, the service worker, voice Ask and wicket push. Two-instance testing found a migration deadlock, a test-channel clash and a Redis member collision, all fixed. I chose Postgres as the source of truth and Redis as the fast path only, and that the offline view must say plainly that it isn't live.
- 26 Dec: I asked for a bolder, less generic look before deploying. Claude proposed a direction from real cricket objects (tin-plate scoreboard, scorebook cells, honours board) and rebuilt the UI; I had it swap a font whose slashed zero hurt readability.
- 27 Dec: on the live site an AI innings headline came out as just "Mumbai Mavericks": the model's hidden thinking used up the token limit, and the cut-off reply had no wrong number, so the guard passed it. Claude made the LLM client reject any reply that hit the limit, added thinking room to every call, and required a full sentence. I then asked for a bug hunt across the app; it found and fixed a blocklist bypass (a trailing "!"), a socket that stayed silent when `since` was ahead of the match, a leader-lock connection that could die without anyone noticing, and missed chat after a reconnect.
- 27 Dec: the live logs showed commentary calling the LLM on almost every ball and getting HTTP 429 from Gemini. At my request Claude made every AI feature pause after a 429 (respecting the provider's retry delay), limited AI commentary to wickets and boundaries, and capped it at 40% of the daily budget so Ask keeps the quota. I then decided AI commentary should be a switch, off by default: the server only calls the LLM for commentary while at least one fan has it on.
