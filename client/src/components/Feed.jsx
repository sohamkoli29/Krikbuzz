// Ball-by-ball feed, newest first, with the commentary line for each ball.
// Commentary can arrive a moment after its ball (the AI runs after publish),
// so the line fades in when it lands.
import { AnimatePresence, motion } from 'motion/react';
import { ballKind, ballLabel, scoreMark } from '../lib/cricket.js';

export default function Feed({ balls, commentary }) {
  const recent = balls.slice(-40).reverse();
  if (!recent.length) {
    return <p className="empty">Nothing bowled yet. Each ball lands here with a line of commentary.</p>;
  }
  return (
    <ol className="feed" aria-label="Ball by ball">
      <AnimatePresence initial={false}>
        {recent.map((b) => {
          const text = commentary[b.seq] ?? b.commentary;
          return (
            <motion.li
              key={b.seq}
              className={`feed-row feed-${ballKind(b)}`}
              // Opacity only: moving rows (layout / y) made a new row
              // overlap the one under it while the list shifted.
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0 } }}
              transition={{ duration: 0.35 }}
            >
              <span className="feed-over">{ballLabel(b)}</span>
              <span className={`cell mark-${ballKind(b)}`}>{scoreMark(b)}</span>
              <div className="feed-body">
                <p className="feed-who">
                  {b.bowler} to {b.batter}
                </p>
                {text ? (
                  <motion.p className="feed-text" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                    {text}
                  </motion.p>
                ) : (
                  <p className="feed-text feed-pending">…</p>
                )}
              </div>
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ol>
  );
}
