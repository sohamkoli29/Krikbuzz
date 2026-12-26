// The "Manhattan": runs per over as bars, the chart TV coverage uses.
// Both innings of the current match side by side, so the chase can be read
// against the first innings over by over. A wicket in an over puts a red
// mark on top of its bar. Plain SVG.
import { overNumber } from '../lib/cricket.js';

function perOver(balls, cycle, innings, overs) {
  const rows = Array.from({ length: overs }, () => ({ runs: 0, wickets: 0, bowled: false }));
  for (const b of balls) {
    if (b.cycle !== cycle || b.innings !== innings || b.over >= overs) continue;
    rows[b.over].runs += b.runs;
    rows[b.over].bowled = true;
    if (b.wicket) rows[b.over].wickets += 1;
  }
  return rows;
}

export default function Manhattan({ balls, current, oversPerInnings }) {
  if (!current || !oversPerInnings) return null;
  const overs = oversPerInnings;
  const first = perOver(balls, current.cycle, 1, overs);
  const second = current.innings === 2 ? perOver(balls, current.cycle, 2, overs) : null;
  const max = Math.max(12, ...first.map((r) => r.runs), ...(second ?? []).map((r) => r.runs));
  const H = 90;
  const W = 300;
  const groupW = W / overs;
  const barW = Math.min(second ? 26 : 40, second ? groupW * 0.3 : groupW * 0.5);
  const y = (runs) => H - (runs / max) * (H - 14);

  const bar = (r, i, inn) => {
    if (!r.bowled) return null;
    const x = i * groupW + groupW / 2 + (second ? (inn === 1 ? -barW - 1 : 1) : -barW / 2);
    return (
      <g key={`${inn}-${i}`} className={`mh-bar mh-inn${inn}`}>
        <rect x={x} y={y(r.runs)} width={barW} height={H - y(r.runs)} />
        <text x={x + barW / 2} y={y(r.runs) - 3} textAnchor="middle" className="mh-val">
          {r.runs}
        </text>
        {r.wickets > 0 &&
          Array.from({ length: r.wickets }, (_, k) => (
            <circle key={k} cx={x + barW / 2} cy={y(r.runs) - 17 - k * 6} r="2.2" className="mh-wkt" />
          ))}
      </g>
    );
  };

  const summary = `Runs per over. First innings: ${first.filter((r) => r.bowled).map((r) => r.runs).join(', ') || 'none yet'}.${
    second ? ` Chase: ${second.filter((r) => r.bowled).map((r) => r.runs).join(', ') || 'none yet'}.` : ''
  }`;

  return (
    <figure className="manhattan">
      <figcaption className="mh-head">
        <span className="mh-title">Runs per over</span>
        {second && (
          <span className="mh-key">
            <span className="key-box mh-inn1" /> {current.bowlingTeam}
            <span className="key-box mh-inn2" /> {current.battingTeam}
          </span>
        )}
      </figcaption>
      <svg viewBox={`0 -14 ${W} ${H + 28}`} role="img" aria-label={summary}>
        <line x1="0" x2={W} y1={H} y2={H} className="mh-base" />
        {first.map((r, i) => bar(r, i, 1))}
        {second?.map((r, i) => bar(r, i, 2))}
        {first.map((_, i) => (
          <text key={i} x={i * groupW + groupW / 2} y={H + 13} textAnchor="middle" className="mh-axis">
            {overNumber(i)}
          </text>
        ))}
      </svg>
    </figure>
  );
}
