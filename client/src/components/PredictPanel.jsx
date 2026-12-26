// Predict the runs in the next over. The server decides what is open
// (match.predictionOpen) and locks it the moment that over's first ball is
// stored; this panel only mirrors that and shows the server's answer.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { BUCKETS, bucketLabel, overNumber } from '../lib/cricket.js';
import Leaderboard from './Leaderboard.jsx';

const sameOver = (a, b) => a && b && a.cycle === b.cycle && a.innings === b.innings && a.over === b.over;

function Confetti() {
  const pieces = Array.from({ length: 18 }, (_, i) => i);
  return (
    <div className="confetti" aria-hidden="true">
      {pieces.map((i) => (
        <motion.span
          key={i}
          className={`confetti-bit c${i % 3}`}
          initial={{ x: 0, y: 0, opacity: 1, rotate: 0 }}
          animate={{ x: (i - 9) * 14, y: [0, -70 - (i % 5) * 12, 90], opacity: [1, 1, 0], rotate: i * 40 }}
          transition={{ duration: 1.4, ease: 'easeOut' }}
        />
      ))}
    </div>
  );
}

export default function PredictPanel({ match, lastOver, leaderboard, onNeedAuth }) {
  const { user, token, logout } = useAuth();
  const reduce = useReducedMotion();
  const open = match?.predictionOpen ?? null;
  const [mine, setMine] = useState([]);
  const [sending, setSending] = useState(null);
  const [error, setError] = useState(null);
  const [celebrate, setCelebrate] = useState(false);
  const seen = useRef(new Set());
  const primed = useRef(false);

  const loadMine = useCallback(async () => {
    if (!token) return setMine([]);
    try {
      const { predictions } = await api(`/api/matches/${match.id}/predictions/mine`, { token });
      // A call that turned exact since the last load -> celebrate once.
      // The first load only records what was already scored.
      const key = (p) => `${p.cycle}:${p.innings}:${p.over}`;
      const newlyExact = predictions.some((p) => p.points === 10 && !seen.current.has(key(p)));
      if (primed.current && newlyExact && !reduce) {
        setCelebrate(true);
        setTimeout(() => setCelebrate(false), 1500);
      }
      predictions.filter((p) => p.status !== 'open').forEach((p) => seen.current.add(key(p)));
      primed.current = true;
      setMine(predictions);
    } catch {
      /* the list is a nice-to-have; the buttons still work */
    }
  }, [match?.id, token, reduce]);

  useEffect(() => {
    loadMine();
  }, [loadMine, lastOver?.seq]);

  useEffect(() => setError(null), [open?.over, open?.innings]);

  const myPick = mine.find((p) => sameOver(p, open));

  async function predict(bucket) {
    if (!user) return onNeedAuth('Sign in to predict the next over.');
    setSending(bucket);
    setError(null);
    try {
      await api(`/api/matches/${match.id}/predictions`, {
        method: 'POST',
        token,
        body: { innings: open.innings, over: open.over, bucket },
      });
      await loadMine();
    } catch (err) {
      if (err.body?.code === 'LOCKED') setError('That over has started, so predictions for it are closed.');
      else if (err.body?.code === 'DUPLICATE') setError('You already predicted this over.');
      else if (err.status === 401) {
        logout();
        onNeedAuth('Your session expired. Sign in again to predict.');
      }
      else setError(err.message);
      await loadMine();
    } finally {
      setSending(null);
    }
  }

  const results = mine.filter((p) => p.status !== 'open').slice(0, 6);

  return (
    <div className="predict">
      <section className="predict-card" aria-labelledby="predict-title">
        <AnimatePresence>{celebrate && <Confetti />}</AnimatePresence>
        {open ? (
          <>
            <h2 id="predict-title" className="predict-q">
              Runs in over {overNumber(open.over)}
              {open.innings === 2 ? ' of the chase' : open.over === 0 ? ' of the next match' : ''}?
            </h2>
            <p className="muted predict-sub">
              Pick a range. Spot on scores 10, one range out scores 3. Locks on the over's first ball.
            </p>
            <div className="buckets" role="group" aria-label="Choose a run range">
              {BUCKETS.map((b) => {
                const picked = myPick?.bucket === b.value;
                return (
                  <motion.button
                    key={b.value}
                    className={`bucket ${picked ? 'is-picked' : ''}`}
                    whileTap={{ scale: 0.94 }}
                    disabled={Boolean(myPick) || sending !== null}
                    aria-pressed={picked}
                    onClick={() => predict(b.value)}
                  >
                    <span className="bucket-runs">{b.label}</span>
                    <span className="bucket-unit">runs</span>
                  </motion.button>
                );
              })}
            </div>
            <p className="predict-status" aria-live="polite">
              {sending
                ? 'Sending…'
                : myPick
                  ? `Locked in: ${bucketLabel(myPick.bucket)} runs. Scored when over ${overNumber(open.over)} ends.`
                  : !user
                    ? 'Sign in to play.'
                    : ''}
            </p>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
          </>
        ) : (
          <>
            <h2 id="predict-title" className="predict-q">
              Between overs
            </h2>
            <p className="muted">The next prediction opens once the new over is set up.</p>
          </>
        )}
      </section>

      {lastOver && (
        <p className="over-result">
          Over {overNumber(lastOver.over)} went for <strong>{lastOver.runs}</strong> ({bucketLabel(lastOver.bucket)}).
        </p>
      )}

      {user && results.length > 0 && (
        <section aria-labelledby="mine-title">
          <h3 id="mine-title" className="section-title">
            Your calls
          </h3>
          <ul className="mine">
            {results.map((p) => (
              <li key={`${p.cycle}-${p.innings}-${p.over}`} className={`mine-row pts-${p.points ?? 0}`}>
                <span>
                  {p.innings === 2 ? '2nd' : '1st'} inns, over {overNumber(p.over)}
                </span>
                <span>
                  {bucketLabel(p.bucket)}
                  {p.actualRuns !== null && p.actualRuns !== undefined && <span className="muted">, went for {p.actualRuns}</span>}
                </span>
                <strong>{p.status === 'void' ? 'void' : `+${p.points}`}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Leaderboard rows={leaderboard} meId={user?.id} />
    </div>
  );
}
