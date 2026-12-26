// Light-bulb lettering, drawn as SVG circles. Unlit bulbs stay faintly
// visible, like a real board in daylight. `sweep` lights the word column by
// column (a CSS animation per bulb, so the browser does the work, not React).
import { useMemo } from 'react';
import { layoutText } from '../lib/matrixFont.js';

export default function Bulbs({ text, cols: minCols = 0, tone = 'amber', sweep = false, className = '', title }) {
  const { cols, lit, width } = useMemo(() => {
    const l = layoutText(text);
    const c = Math.max(l.cols, minCols);
    const offset = Math.floor((c - l.cols) / 2); // centre the word on a wider board
    return { cols: c, width: c, lit: l.lit.map(([x, y]) => [x + offset, y]) };
  }, [text, minCols]);

  const litSet = useMemo(() => new Set(lit.map(([x, y]) => `${x}:${y}`)), [lit]);
  const unlit = [];
  for (let x = 0; x < cols; x += 1) for (let y = 0; y < 7; y += 1) if (!litSet.has(`${x}:${y}`)) unlit.push([x, y]);

  return (
    <svg
      className={`bulbs bulbs-${tone} ${sweep ? 'is-sweep' : ''} ${className}`}
      viewBox={`-0.5 -0.5 ${width} 7`}
      preserveAspectRatio="xMidYMid meet"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : 'true'}
    >
      {unlit.map(([x, y]) => (
        <circle key={`u${x}:${y}`} cx={x} cy={y} r="0.34" className="bulb-off" />
      ))}
      {lit.map(([x, y]) => (
        <circle
          key={`l${x}:${y}`}
          cx={x}
          cy={y}
          r="0.4"
          className="bulb-on"
          style={sweep ? { animationDelay: `${x * 22}ms` } : undefined}
        />
      ))}
    </svg>
  );
}
