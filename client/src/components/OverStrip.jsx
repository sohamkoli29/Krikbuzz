// The deliveries of the over in progress, as chips. New chips pop in.
import { AnimatePresence, motion } from 'motion/react';
import { ballCode, ballKind, overNumber } from '../lib/cricket.js';

export default function OverStrip({ balls, current }) {
  if (!current) return null;
  const inOver = balls.filter((b) => b.cycle === current.cycle && b.innings === current.innings && b.over === current.over);
  const runs = inOver.reduce((s, b) => s + b.runs, 0);
  return (
    <section className="strip" aria-label={`Over ${overNumber(current.over)}`}>
      <p className="strip-label">
        Over {overNumber(current.over)} <span className="muted">{runs} {runs === 1 ? 'run' : 'runs'}</span>
      </p>
      <ol className="strip-chips">
        <AnimatePresence initial={false}>
          {inOver.map((b) => (
            <motion.li
              key={b.seq}
              className={`chip chip-${ballKind(b)}`}
              initial={{ scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 400, damping: 22 }}
            >
              {ballCode(b)}
            </motion.li>
          ))}
        </AnimatePresence>
      </ol>
    </section>
  );
}
