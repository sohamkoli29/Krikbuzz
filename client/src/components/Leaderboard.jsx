// Live top 10, styled as a pavilion honours board: gilt lettering on a dark
// panel. Motion's `layout` slides a name to its new place when ranks change.
import { motion } from 'motion/react';

export default function Leaderboard({ rows, meId }) {
  return (
    <section aria-labelledby="lb-title">
      <h3 id="lb-title" className="honours-title">
        Honours board
      </h3>
      {rows.length === 0 ? (
        <p className="empty">No names yet. Call an over right and yours goes up first.</p>
      ) : (
        <ol className="honours">
          {rows.slice(0, 10).map((r) => (
            <motion.li
              layout
              key={r.userId}
              className={`lb-row ${r.userId === meId ? 'is-me' : ''}`}
              transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            >
              <span className="lb-rank">{r.rank}</span>
              <span className="lb-name">
                {r.name}
                {r.userId === meId && <span className="muted"> (you)</span>}
              </span>
              <span className="lb-exact" title="Exact calls">
                {r.exact} exact
              </span>
              <span className="lb-pts">{r.points}</span>
            </motion.li>
          ))}
        </ol>
      )}
    </section>
  );
}
