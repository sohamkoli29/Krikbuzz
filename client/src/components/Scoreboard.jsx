// The ground scoreboard: painted board, tin plates. Total, wickets and
// overs are the big plates; each batter has their runs; the "last ball"
// slot shows what just happened (4, 6, W, a dot...), as old boards did.
import Plates from './Plates.jsx';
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

export default function Scoreboard({ ball, balls, match }) {
  if (!ball) {
    return (
      <section className="board" aria-label="Scoreboard">
        <p className="board-team">{match?.title}</p>
        <p className="board-wait">First ball coming up.</p>
      </section>
    );
  }
  const s = ball.score;
  const need = s.target ? s.target - s.runs : null;
  const ballsLeft = s.target && match?.oversPerInnings ? match.oversPerInnings * 6 - s.legalBalls : null;
  const out = ball.wicket?.playerOut;
  const batters = [ball.batter, ball.nonStriker].filter((n) => n !== out);
  const kind = ballKind(ball);

  return (
    <section className="board" aria-label="Scoreboard">
      <header className="board-head">
        <p className="board-team">{ball.battingTeam}</p>
        <p className="board-vs">v {ball.bowlingTeam}</p>
      </header>

      <div className="board-main">
        <div className="tally tally-total">
          <Plates value={s.runs} width={3} label="Total" />
          <span className="tally-label">Total</span>
        </div>
        <div className="tally">
          <Plates value={s.wickets} width={1} label="Wickets" />
          <span className="tally-label">Wkts</span>
        </div>
        <div className="tally">
          <Plates value={s.overs} label="Overs" />
          <span className="tally-label">Overs</span>
        </div>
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
                <Plates value={line.runs} width={2} size="sm" label={`${name} runs`} />
                <span className="batter-balls">({line.faced})</span>
              </li>
            );
          })}
          {out && <li className="batter-new">New batter coming in</li>}
        </ol>
        <div className={`last-ball last-${kind}`}>
          <Plates value={ballCode(ball)} size="sm" label="Last ball" />
          <span className="tally-label">Last ball</span>
        </div>
      </div>

      <p className="board-foot">
        {s.target ? (
          need > 0 && ballsLeft > 0 && s.wickets < 10 ? (
            <strong className="chase">
              Need {need} off {ballsLeft} {ballsLeft === 1 ? 'ball' : 'balls'}
            </strong>
          ) : (
            <strong className="chase">{need <= 0 ? 'Target reached' : 'Innings over'}</strong>
          )
        ) : (
          <span>First innings</span>
        )}
        <span>Run rate {s.runRate.toFixed(2)}</span>
        {s.target ? <span>Target {s.target}</span> : null}
        <span>{ball.bowler} bowling</span>
      </p>
    </section>
  );
}
