// Full-width flash for FOUR, SIX and WICKET, only for balls that just
// happened (never for replayed history). Skipped when reduced motion is on.
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

const LABEL = { four: 'Four', six: 'Six', wicket: 'Wicket' };

export default function Burst({ ball }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(null);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    if (!ball || reduce) return;
    const fresh = Date.now() - Date.parse(ball.ts) < 4000;
    const kind = ball.wicket ? 'wicket' : ball.runsBat === 6 ? 'six' : ball.runsBat === 4 ? 'four' : null;
    if (!fresh || !kind) return;
    setShown({ kind, seq: ball.seq });
    if (kind === 'wicket') navigator.vibrate?.(120);
    // The timer lives in a ref so the next (plain) ball doesn't cancel it
    // and leave the stamp stuck on screen.
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setShown(null), 1100);
  }, [ball, reduce]);

  return (
    <AnimatePresence>
      {shown && (
        <motion.div
          key={shown.seq}
          className={`burst burst-${shown.kind}`}
          aria-hidden="true"
          initial={{ opacity: 0, scale: 1.6 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0 }}
          transition={{ type: 'spring', stiffness: 300, damping: 18 }}
        >
          {LABEL[shown.kind]}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
