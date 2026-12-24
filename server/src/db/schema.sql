-- Idempotent schema: safe to run on every boot.

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  email         TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Case-insensitive unique email: "A@x.com" and "a@x.com" are the same user.
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx ON users (lower(email));

CREATE TABLE IF NOT EXISTS matches (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  team_a     TEXT NOT NULL,
  team_b     TEXT NOT NULL,
  -- Highest seq handed out so far. Incremented in the same transaction
  -- as the ball insert, so seq values are gap-free and never reused.
  last_seq   INTEGER NOT NULL DEFAULT 0,
  -- Simulator snapshot so it resumes after a restart.
  sim_state  JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS balls (
  id            BIGSERIAL PRIMARY KEY,
  match_id      TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq           INTEGER NOT NULL,
  cycle         INTEGER NOT NULL,           -- which looped match this ball belongs to
  innings       SMALLINT NOT NULL CHECK (innings IN (1, 2)),
  over          SMALLINT NOT NULL,          -- 0-based over index ("3.4" = over 3)
  ball_in_over  SMALLINT NOT NULL,          -- legal balls bowled in this over after this delivery
  batting_team  TEXT NOT NULL,
  bowling_team  TEXT NOT NULL,
  batter        TEXT NOT NULL,
  non_striker   TEXT NOT NULL,
  bowler        TEXT NOT NULL,
  runs_bat      SMALLINT NOT NULL DEFAULT 0,  -- runs off the bat
  extras_type   TEXT CHECK (extras_type IN ('wide', 'noball', 'bye', 'legbye')),
  extras_runs   SMALLINT NOT NULL DEFAULT 0,
  legal         BOOLEAN NOT NULL,           -- wides and no-balls are not legal
  wicket_kind   TEXT,                       -- bowled, caught, lbw, run out, stumped
  player_out    TEXT,
  shot_angle    SMALLINT,                   -- degrees, 0 = straight down the ground
  shot_distance REAL,                       -- 0..1 of the boundary radius
  score         JSONB NOT NULL,             -- innings scoreboard after this ball
  commentary    TEXT,                       -- filled in later by the AI, never blocks the ball
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_id, seq)                    -- also the index for ?since= replay
);

INSERT INTO matches (id, title, team_a, team_b)
VALUES ('demo', 'Mumbai Mavericks vs Chennai Chargers', 'Mumbai Mavericks', 'Chennai Chargers')
ON CONFLICT (id) DO NOTHING;

-- One row per fan per over. "cycle" is needed because the demo match loops:
-- innings 1, over 0 happens again in every cycle.
CREATE TABLE IF NOT EXISTS predictions (
  id          BIGSERIAL PRIMARY KEY,
  match_id    TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cycle       INTEGER NOT NULL,
  innings     SMALLINT NOT NULL CHECK (innings IN (1, 2)),
  over        SMALLINT NOT NULL CHECK (over >= 0),
  bucket      TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'scored', 'void')),
  points      SMALLINT,
  actual_runs SMALLINT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  scored_at   TIMESTAMPTZ,
  UNIQUE (user_id, match_id, cycle, innings, over)   -- no double predictions
);
-- Scoring looks up the open predictions of one over.
CREATE INDEX IF NOT EXISTS predictions_open_over_idx
  ON predictions (match_id, cycle, innings, over) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS predictions_board_idx ON predictions (match_id, user_id);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         BIGSERIAL PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_messages_match_idx ON chat_messages (match_id, id DESC);

-- G2: one AI/code summary per finished innings (late joiners read it via REST).
CREATE TABLE IF NOT EXISTS innings_summaries (
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle      INTEGER NOT NULL,
  innings    SMALLINT NOT NULL,
  data       JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, cycle, innings)
);

-- Web Push subscriptions for wicket alerts. No login needed; the endpoint
-- is the browser's own push address, unique per browser.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         BIGSERIAL PRIMARY KEY,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
