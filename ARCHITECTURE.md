# Architecture

![Krikbuzz Live architecture](docs/architecture.svg)

One Node process serves everything on one origin: the built React app, the REST API under `/api` and the WebSocket under `/ws`. Postgres is the source of truth. Redis is optional and only makes things faster or shared across instances; nothing is lost without it.

```
client/   React (Vite) + Motion, hand-written SVG
server/   Express 5 + ws hub + simulator + AI services
  src/sim        engine (pure), simulator loop, ball store, leader lock, prune
  src/ws         WebSocket hub: replay, dedupe, gap fill
  src/score      scoreboard maths (pure)
  src/predictions rules (pure) + store (locking, scoring)
  src/chat       rate limit, moderation, store
  src/llm        OpenAI-compatible client, call budget
  src/ask        facts (pure), grounding guard, rules fallback
  src/commentary, src/summary   AI that runs after a ball, never before it
  src/scale      Redis bridge, Redis rate limit, presence (G1)
  tests/         contract + unit tests, real-Postgres and Redis tests
scripts/  smoke test, 50-client WebSocket check, 2-instance scale check
```

## The life of one ball

1. The simulator computes the next delivery from the saved state (a pure function, `sim/engine.js`).
2. `insertBall` runs one transaction: `UPDATE matches SET last_seq = last_seq + 1 ... RETURNING last_seq` gives the ball its `seq` and saves the new simulator state, then the ball is inserted. The UPDATE holds the match row lock until COMMIT, so two writers can never get the same `seq`, and a failed insert rolls the counter back, so there are no gaps.
3. If the ball ends an over, that over's predictions are scored **in the same transaction**: they are scored exactly once, and only if the ball was really stored.
4. After COMMIT the ball is published to the event bridge, then to every hub, then to every socket. It is serialised once per instance, not once per socket.
5. Only then does anything slow start: AI commentary, wicket push, the innings summary. They never sit in front of the ball.

Only one process bowls. It holds a Postgres session advisory lock (`pg_try_advisory_lock`); the lock dies with its connection, a cheap query every 10 s notices a connection that died quietly, and during a rolling deploy the new copy waits until the old one frees the lock, then resumes from the saved state.

## Reconnect replay

A fan connects to `/ws?matchId=demo&since=<lastSeq>`:

1. The socket joins the match room **first**, with live balls going into a buffer.
2. The hub reads every stored ball with `seq > since` (the `UNIQUE (match_id, seq)` index) and sends them in order.
3. It flushes the buffer, skipping any `seq` it already sent.
4. The socket goes live.

Querying first and subscribing afterwards would lose a ball bowled between the two steps. Subscribing first closes that gap, and the seq check removes the duplicates the overlap creates. The flush and the switch to live happen in one synchronous loop, so nothing can slip between them.

**Gap fill:** if a live ball arrives with `seq > lastSeq + 1` (for example a Redis message lost while a subscriber reconnected), the hub holds it back, fetches the missing balls from Postgres, then continues. After 3 tries it accepts the gap (the balls were pruned) instead of stalling.

**Client side:** the browser keeps `lastSeq`, drops any ball with `seq <= lastSeq`, and reconnects with backoff (0.5 s doubling to 10 s, times a random 0.5 to 1.0 so thousands of fans don't reconnect in the same instant). It retries at once when the tab comes back online or visible, closes a socket that has been silent for 20 s (balls come every 2 s, so the connection is dead), and reloads chat and the leaderboard after a reconnect, because only balls are replayed.

A `since` ahead of the match (a client from before a database reset) is treated as "live from now"; otherwise every new ball would look like a duplicate.

## Prediction locking

The open over is always "the next over that hasn't started yet", computed from the simulator's saved state. It locks when that over's first delivery is stored; a wide counts, because the over has started.

Placing a prediction runs `SELECT sim_state FROM matches ... FOR SHARE`, checks the open over, then inserts. Storing a ball does `UPDATE matches`, which needs the exclusive row lock, so the two can't overlap:

- if the prediction gets the lock first, the ball waits until it commits, so the prediction really was made before the over started;
- if the ball got there first, the prediction waits, reads the new state, sees the over has started and gets `409 LOCKED`.

Many predictions can hold `FOR SHARE` together, so fans don't block each other. "One per fan per over" is the `UNIQUE (user_id, match_id, cycle, innings, over)` constraint with `ON CONFLICT DO NOTHING`, so two requests sent at the same moment can't both get in.

Scoring: the over's runs include extras. 10 points for the right bucket, 3 for the adjacent one (`0-5` ↔ `6-10` ↔ `11+`), 0 otherwise. If an innings ends early (all out, or the chase is won), later overs of it will never be bowled, so their predictions become `void`. The client never decides locking or points: it shows what the server says.

## Scoreboard maths

Every ball carries the score after it (`runs`, `wickets`, `overs`, `legalBalls`, `runRate`, `target`), computed once on the server from the engine state. Wides and no-balls add a run and are not legal deliveries, so they don't advance the over. `overs` is `floor(legal / 6).(legal % 6)`. Run rate is `runs × 6 / legalBalls`; required rate is `runsNeeded × 6 / ballsLeft`. The target is the first innings total plus one. An innings ends at 10 wickets, at the last legal ball, or when the target is reached. The ball's `over` is 0-based.

## AI grounding

The rule: code computes every number, the LLM only words it, and a check throws away anything it can't verify.

- **Ask the match:** `ask/facts.js` turns the stored balls into numbered fact lines (scores, every batter and bowler, partnerships, fall of wickets, required rate). The LLM gets only those facts and the question, which is fenced as data. Its answer then passes `checkGrounded`: every number must appear in the facts, and it may not name a player who isn't in them. A failed check, a timeout, an error or a reply cut off at the token limit all fall back to rule-based answers from the same facts. Questions the data can never answer (who will win, career stats) are refused before any LLM call.
- **Commentary:** the LLM gets the ball's facts and may write one line; the same guard checks it, otherwise a template line is used. It is off by default: a fan turns it on with the "AI commentary" switch (a `{"type":"prefs","aiCommentary":true}` message on the socket), and the server calls the LLM only while at least one fan on any instance has it on. Even then it is used only for wickets and boundaries, within a per-minute budget and at most 40% of the day's calls, so Ask keeps most of the quota.
- **Moderation:** a local blocklist first (handles "f.u.c.k", "sh1t", repeated letters), then an LLM check. If the LLM is slow or down the message is allowed (fail-open), because chat must stay realtime and the blocklist has already caught obvious abuse.
- **Innings summary (G2):** code computes the headline and the 3 highlights; the LLM may only reword the headline, which must pass the guard and be a full sentence.
- Every call has a hard timeout and draws from a daily budget. After an HTTP 429 every AI feature pauses (the provider's retry delay, or 1 minute doubling up to 15) instead of calling again on the next ball, and uses its fallback meanwhile. With no `LLM_API_KEY` every feature still works on its fallback.

## Data model

| Table | Key columns | Constraints that matter |
| --- | --- | --- |
| `users` | id, email, password_hash (bcrypt), name, role | unique `lower(email)`; role is `fan` or `admin` |
| `matches` | id, title, team_a, team_b, last_seq, sim_state (jsonb) | `last_seq` is the seq counter; `sim_state` lets a new leader resume |
| `balls` | match_id, seq, cycle, innings, over, ball_in_over, batter, bowler, runs_bat, extras_type, extras_runs, legal, wicket_kind, player_out, shot_angle, shot_distance, score (jsonb), commentary | `UNIQUE (match_id, seq)`, also the replay index |
| `predictions` | user_id, match_id, cycle, innings, over, bucket, status, points, actual_runs | `UNIQUE (user_id, match_id, cycle, innings, over)`; bucket and status checked |
| `chat_messages` | match_id, user_id, text, created_at | index `(match_id, id DESC)` for recent messages |
| `innings_summaries` | match_id, cycle, innings, data (jsonb) | primary key `(match_id, cycle, innings)` |
| `push_subscriptions` | endpoint, p256dh, auth, match_id | unique endpoint |

`cycle` is the match number: the demo match loops forever, so a ball is identified by `(match_id, seq)` and its place in the game by `(cycle, innings, over)`. Old cycles are pruned hourly in small batches (the last 200 are kept), so the database stays small until 31 Jan.

## Scale-out (G1)

With `REDIS_URL` set, every WebSocket message goes through a Redis channel and every instance (the sender too) re-emits what it receives to its own sockets. Balls only come from the one simulator leader, and Redis keeps the order of one publisher, so they arrive in seq order; a lost message is caught by the hub's gap fill. The chat limit is a Lua sliding window on a Redis sorted set, atomic across instances, with the in-memory limiter as a fallback if Redis fails. Each instance writes its socket count to Redis every 5 s with a 15 s expiry, so commentary knows when anyone is watching anywhere.

## Trade-offs

- **Postgres for ordering, not Redis.** The seq comes from a row lock in the same transaction as the insert. It costs one round trip per ball, which is nothing at one ball every 2 s, and replay is a plain indexed query.
- **Subscribe-then-replay over a message log.** Simpler than Kafka-style offsets and exact for one match. The price is a short buffer per reconnecting socket.
- **AI after the ball, fail-open moderation.** A slow LLM can delay a commentary line, never a ball or a chat message. The price: a rude message the blocklist misses gets through while the LLM is down.
- **JWT in localStorage.** Simple for a single-page app with no cookies or CSRF handling. The risk is XSS reading the token; React escapes output and there is no HTML injection, but an httpOnly cookie would be safer.
- **In-memory rate limit by default.** Correct on one instance; with Redis it becomes shared. Login has no rate limit yet.
- **One looping demo match.** The schema supports many matches, but the simulator and UI run one, which is what the brief asks for.
- **Rolling deploy pause.** On a deploy or failover the next leader takes over within about 2.5 s, so fans see a short pause but no missing or repeated ball.

## What breaks first at 100,000 fans

1. **Fan-out on one process.** One Node process can push to a few tens of thousands of sockets. Next: several hub instances behind a load balancer with the Redis bridge (already built), each holding a share of the sockets.
2. **Reconnect storms.** If a hub restarts, thousands of fans replay from Postgres at once. Jitter spreads them; next steps are serving recent balls from an in-memory ring buffer per instance and hitting Postgres only for older gaps.
3. **Over-boundary prediction bursts.** Many inserts just before a lock, all taking `FOR SHARE` on one match row. Next: a connection pooler (PgBouncer) and, if needed, accepting predictions into Redis and writing them in batches, with the lock decided by the seq at which they arrived.
4. **Chat volume.** Every message goes to every fan. Next: rooms or sampling for very large crowds, and the AI moderation budget limited to messages the blocklist can't decide.
5. **LLM cost.** Commentary already runs only while someone watches and within a budget; at scale, one line per ball is shared by everyone, so cost does not grow with fans. Ask would need caching of common questions per ball.
