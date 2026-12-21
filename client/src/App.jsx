// Day 1 placeholder screen: proves the full path works end to end
// (REST snapshot -> WebSocket replay -> live balls). Real UI on day 25.
import { useEffect, useState } from 'react';
import { connectLive } from './lib/liveSocket.js';

const MATCH_ID = 'demo';
const FEED_SIZE = 12;

function chipText(b) {
  if (b.wicket) return 'W';
  if (b.extras?.type === 'wide') return `${b.runs}wd`;
  if (b.extras?.type === 'noball') return `${b.runs}nb`;
  if (b.extras) return `${b.runs}${b.extras.type === 'bye' ? 'b' : 'lb'}`;
  return String(b.runs);
}

function describe(b) {
  if (b.wicket) return `${b.wicket.playerOut} out, ${b.wicket.kind}`;
  return `${b.bowler} to ${b.batter}`;
}

export default function App() {
  const [status, setStatus] = useState('connecting');
  const [error, setError] = useState(null);
  const [balls, setBalls] = useState([]);

  useEffect(() => {
    let stop = () => {};
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/matches');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const match = (await res.json()).find((m) => m.id === MATCH_ID);
        if (cancelled) return;
        // Ask the socket to replay just the last few balls, then go live.
        const since = Math.max(0, (match?.lastSeq ?? 0) - FEED_SIZE);
        stop = connectLive({
          matchId: MATCH_ID,
          since,
          onStatus: setStatus,
          onBall: (b) => setBalls((prev) => [b, ...prev].slice(0, FEED_SIZE)),
        });
      } catch (e) {
        setError(e.message);
      }
    })();
    return () => {
      cancelled = true;
      stop();
    };
  }, []);

  const latest = balls[0];

  return (
    <main>
      <h1>Krikbuzz Live</h1>
      <span className="status" data-state={status} role="status">{status}</span>
      {error && <p role="alert">Could not load the match: {error}</p>}
      {!error && !latest && <p className="muted">Waiting for the first ball…</p>}
      {latest && (
        <section aria-label="Scoreboard">
          <p className="muted">
            {latest.battingTeam} · innings {latest.innings}
            {latest.score.target ? ` · target ${latest.score.target}` : ''}
          </p>
          <p className="score" aria-live="polite">
            {latest.score.runs}/{latest.score.wickets}
            <span className="muted"> ({latest.score.overs} ov, RR {latest.score.runRate})</span>
          </p>
        </section>
      )}
      <ol className="feed" aria-label="Ball by ball">
        {balls.map((b) => (
          <li key={b.seq}>
            <span className="chip">{chipText(b)}</span>
            <span>
              {b.over}.{b.ballInOver} {describe(b)}
            </span>
          </li>
        ))}
      </ol>
    </main>
  );
}
