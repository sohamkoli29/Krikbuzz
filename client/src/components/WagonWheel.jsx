// The field from above, batter at the centre, bowler's end at the top.
// Each scoring shot of the current innings is a line at its angle;
// a boundary reaches the rope. Plain SVG, no chart library.
import { motion } from 'motion/react';
import { ballKind } from '../lib/cricket.js';

const C = 100; // centre of a 200 x 200 viewBox
const ROPE = 88;

function point(angle, distance) {
  // angle 0 = straight down the ground (up on screen), clockwise
  const rad = (angle * Math.PI) / 180;
  const r = Math.min(distance, 1) * ROPE;
  return [C + r * Math.sin(rad), C - r * Math.cos(rad)];
}

export default function WagonWheel({ balls, current }) {
  const shots = current
    ? balls.filter((b) => b.cycle === current.cycle && b.innings === current.innings && b.shot && b.runsBat > 0)
    : [];
  const fours = shots.filter((b) => b.runsBat === 4).length;
  const sixes = shots.filter((b) => b.runsBat === 6).length;
  return (
    <figure className="wheel">
      <svg viewBox="0 0 200 200" role="img" aria-labelledby="wheel-title">
        <title id="wheel-title">
          Wagon wheel: {shots.length} scoring shots this innings, {fours} fours and {sixes} sixes
        </title>
        <ellipse cx={C} cy={C} rx="96" ry="96" className="wheel-outfield" />
        <circle cx={C} cy={C} r={ROPE} className="wheel-rope" />
        <circle cx={C} cy={C} r="46" className="wheel-ring" />
        <rect x={C - 4} y={C - 22} width="8" height="30" rx="1" className="wheel-pitch" />
        {shots.map((b) => {
          const [x, y] = point(b.shot.angle, b.shot.distance);
          return (
            <motion.line
              key={b.seq}
              x1={C}
              y1={C}
              x2={x}
              y2={y}
              className={`wheel-shot wheel-${ballKind(b)}`}
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.5, ease: 'easeOut' }}
            />
          );
        })}
        <circle cx={C} cy={C} r="2.5" className="wheel-batter" />
      </svg>
      <figcaption className="wheel-key">
        <span className="key key-run">1–3</span>
        <span className="key key-four">4s: {fours}</span>
        <span className="key key-six">6s: {sixes}</span>
      </figcaption>
    </figure>
  );
}
