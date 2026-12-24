import Odometer from './Odometer.jsx';

export default function Scoreboard({ ball, match }) {
  if (!ball) {
    return (
      <section className="board" aria-label="Scoreboard">
        <p className="board-team">{match?.title}</p>
        <p className="board-wait">Waiting for the first ball…</p>
      </section>
    );
  }
  const s = ball.score;
  const need = s.target ? s.target - s.runs : null;
  const ballsLeft = s.target && match ? (match.oversPerInnings ?? 3) * 6 - s.legalBalls : null;
  return (
    <section className="board" aria-label="Scoreboard">
      <div className="board-head">
        <p className="board-team">{ball.battingTeam}</p>
        <p className="board-vs">v {ball.bowlingTeam}</p>
      </div>
      <p className="board-score">
        <Odometer value={s.runs} />
        <span className="board-slash" aria-hidden="true">/</span>
        <span className="sr-only"> for </span>
        <Odometer value={s.wickets} />
      </p>
      <dl className="board-stats">
        <div>
          <dt>Overs</dt>
          <dd>{s.overs}</dd>
        </div>
        <div>
          <dt>Run rate</dt>
          <dd>{s.runRate.toFixed(2)}</dd>
        </div>
        <div>
          <dt>{s.target ? 'Target' : 'Innings'}</dt>
          <dd>{s.target ?? ball.innings}</dd>
        </div>
      </dl>
      {s.target && need > 0 && (
        <p className="board-chase">
          Needs {need} from {ballsLeft} {ballsLeft === 1 ? 'ball' : 'balls'}
        </p>
      )}
      {s.target && need <= 0 && <p className="board-chase">Target reached</p>}
      <p className="board-batters">
        {ball.wicket?.playerOut === ball.batter ? 'New batter in' : ball.batter}
        <span className="muted"> and {ball.nonStriker}</span>
      </p>
      <p className="board-bowler muted">{ball.bowler} bowling</p>
    </section>
  );
}
