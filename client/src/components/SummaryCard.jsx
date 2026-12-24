// G2: the latest innings summary, with its 3 highlights.
import { motion } from 'motion/react';

export default function SummaryCard({ summary }) {
  if (!summary) return null;
  return (
    <motion.section
      className="summary"
      aria-labelledby={`sum-${summary.cycle}-${summary.innings}`}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
    >
      <h2 id={`sum-${summary.cycle}-${summary.innings}`} className="summary-title">
        {summary.innings === 2 ? 'Match result' : 'First innings'}
      </h2>
      <p className="summary-head">{summary.headline}</p>
      <ol className="summary-list">
        {summary.highlights.map((h) => (
          <li key={h}>{h}</li>
        ))}
      </ol>
      <p className="answer-src">{summary.source === 'ai' ? 'Worded by AI from the scorecard' : 'From the scorecard'}</p>
    </motion.section>
  );
}
