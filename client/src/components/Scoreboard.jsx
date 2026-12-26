// The ground scoreboard. Score in cricket notation: runs, a slash, wickets
// ("122/2"), so total and wickets can never be read as one number. Overs
// sit apart on smaller plates. Under them, a line of light bulbs spells the
// state of play, and lights up FOUR / SIX / WICKET for a fresh boundary or
// wicket (the one big moment on the page).
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import Plates from './Plates.jsx';
import Bulbs from './Bulbs.jsx';
import { ballCode, ballKind } from '../lib/cricket.js';

// Runs and balls for one batter in the current innings, from the balls we hold.
function batterLine(balls, cur, name) {
  let runs = 0;
  let faced = 0;
  for (const b of balls) {
    if (b.cycle !== cur.cycle || b.innings !== cur.innings || b.batter !== name) continue;
    runs += b.runsBat;
    if (b.extras?.type !== 'wide') faced += 1;
  }
  return { runs, faced };
}

const MOMENT = {
  four: { word: 'FOUR', tone: 'amber' },
  six: { word: 'SIX', tone: 'gold' },
  wicket: { word: 'WICKET', tone: 'red' },
};

// A boundary or wicket that just happened, not one replayed on load. A
// replay delivers many balls within milliseconds; live balls come seconds
// apart. Using arrival gaps (not the ball's server timestamp) also works
// when the phone's clock is wrong.
function useMoment(ball) {
  const [moment, setMoment] = useState(null);
  const lastArrival = useRef(0);
  useEffect(() => {
    if (!ball) return undefined;
    const now = Date.now();
    // The first ball we render is the end of the replay: never a moment.
    const live = lastArrival.current !== 0 && now - lastArrival.current > 700;
    lastArrival.current = now;
    const kind = ballKind(ball);
    if (!MOMENT[kind] || !live) return undefined;
    setMoment({ seq: ball.seq, kind, ball });
    const t = setTimeout(() => setMoment(null), 2400);
    return () => clearTimeout(t);
  }, [ball]);
  return moment;
}

function momentLine(b) {
  if (b.wicket) return `${b.wicket.playerOut}, ${b.wicket.kind}. ${b.bowler} strikes.`;
  return `${b.batter} off ${b.bowler}`;
}

export default function Scoreboard({ ball, balls, match }) {
  const reduce = useReducedMotion();
  const moment = useMoment(ball);
  if (!ball) {
    return (
      <section className="board" aria-label="Scoreboard">
        <p className="board-team">{match?.title}</p>
        <p className="board-wait">First ball coming up.</p>
      </section>
    );
  }
  const s = ball.score;
  const opi = match?.oversPerInnings;
  const need = s.target ? s.target - s.runs : null;
  const ballsLeft = s.target && opi ? opi * 6 - s.legalBalls : null;
  const chasing = s.target && need > 0 && ballsLeft > 0 && s.wickets < 10;
  const out = ball.wicket?.playerOut;
  const batters = [ball.batter, ball.nonStriker].filter((n) => n !== out);
  const kind = ballKind(ball);

  let strip;
  if (!s.target) strip = `RR ${s.runRate.toFixed(2)}`;
  else if (chasing) strip = `${need} OFF ${ballsLeft}`;
  else strip = need <= 0 ? 'CHASED' : 'ALL OVER';

  return (
    <section className={`board ${moment ? `has-moment flash-${moment.kind}` : ''}`} aria-label="Scoreboard">
      <header className="board-head">
        <p className="board-team">{ball.battingTeam}</p>
        <p className="board-vs">v {ball.bowlingTeam}</p>
      </header>

      <div className="board-score">
        <p className="score-main">
          <span className="sr-only">
            {s.runs} for {s.wickets}
          </span>
          <Plates value={s.runs} />
          <span className="score-slash" aria-hidden="true" />
          <Plates value={s.wickets} />
        </p>
        <p className="score-overs">
          <Plates value={s.overs} size="md" label="Overs" />
          <span className="score-overs-label">
            overs{opi ? ` of ${opi}` : ''}
          </span>
        </p>
      </div>

      <div className="board-strip">
        <Bulbs text={strip} cols={59} tone={chasing ? 'gold' : 'amber'} />
      </div>

      <div className="board-lower">
        <ol className="board-batters" aria-label="At the crease">
          {batters.map((name) => {
            const line = batterLine(balls, ball, name);
            return (
              <li key={name}>
                <span className="batter-name">
                  {name}
                  {name === ball.batter && !out ? <span className="on-strike" title="On strike" aria-label="on strike" /> : null}
                </span>
                <Plates value={line.runs} size="sm" label={`${name} runs`} />
                <span className="batter-balls">({line.faced})</span>
              </li>
            );
          })}
          {out && <li className="batter-new">New batter coming in</li>}
        </ol>
        <div className={`last-ball last-${kind}`}>
          <Plates value={ballCode(ball)} size="sm" label="Last ball" />
          <span className="last-label">Last ball</span>
        </div>
      </div>

      <p className="board-foot">
        {s.target ? (
          chasing ? (
            <strong className="chase">
              Need {need} off {ballsLeft} {ballsLeft === 1 ? 'ball' : 'balls'}
            </strong>
          ) : (
            <strong className="chase">{need <= 0 ? 'Target reached' : 'Innings over'}</strong>
          )
        ) : (
          <span>First innings, run rate {s.runRate.toFixed(2)}</span>
        )}
        {s.target ? <span>Target {s.target}</span> : null}
        <span>{ball.bowler} bowling</span>
      </p>

      <AnimatePresence>
        {moment && (
          <motion.div
            key={moment.seq}
            className={`moment moment-${moment.kind}`}
            aria-hidden="true" // screen readers already hear each ball from the live region in App
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduce ? 0 : 0.18 }}
          >
            <Bulbs text={MOMENT[moment.kind].word} tone={MOMENT[moment.kind].tone} sweep={!reduce} className="moment-word" />
            <motion.p
              className="moment-line"
              initial={reduce ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: reduce ? 0 : 0.25 }}
            >
              {momentLine(moment.ball)}
            </motion.p>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
