// The over in progress written as a scorer would: one cell per delivery.
// Scorebook marks: a dot for no run, the runs, a boxed 4 or 6, W for a
// wicket, wd / nb / b / lb for extras.
import { AnimatePresence, motion } from 'motion/react';
import { ballKind, overNumber, scoreMark } from '../lib/cricket.js';

export default function OverStrip({ balls, current }) {
  if (!current) return null;
  const inOver = balls.filter((b) => b.cycle === current.cycle && b.innings === current.innings && b.over === current.over);
  const runs = inOver.reduce((s, b) => s + b.runs, 0);
  const empty = Math.max(0, 6 - inOver.filter((b) => b.legal).length);
  return (
    <section className="over" aria-label={`Over ${overNumber(current.over)}, ${runs} runs so far`}>
      <p className="over-label">
        Over {overNumber(current.over)}
        <span className="over-runs">{runs}</span>
      </p>
      <ol className="over-cells">
        <AnimatePresence initial={false}>
          {inOver.map((b) => (
            <motion.li
              key={b.seq}
              className={`cell mark-${ballKind(b)}`}
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ type: 'spring', stiffness: 420, damping: 26 }}
            >
              {scoreMark(b)}
            </motion.li>
          ))}
        </AnimatePresence>
        {Array.from({ length: empty }, (_, i) => (
          <li key={`e${i}`} className="cell cell-empty" aria-hidden="true" />
        ))}
      </ol>
    </section>
  );
}
