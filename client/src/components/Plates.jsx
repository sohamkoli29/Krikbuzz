// Tin number plates, like a hand-operated ground scoreboard. Each character
// is its own plate; when it changes, the plate flips over (rotateX) to the
// new number. `width` pads with blank plates on the left, as real boards do.
import { AnimatePresence, motion } from 'motion/react';

function Plate({ ch }) {
  if (ch === '.') return <span className="plate-dot" />;
  return (
    <span className="plate">
      <AnimatePresence initial={false}>
        <motion.span
          key={ch}
          className="plate-face"
          initial={{ rotateX: -90, opacity: 0 }}
          animate={{ rotateX: 0, opacity: 1 }}
          exit={{ rotateX: 90, opacity: 0 }}
          transition={{ duration: 0.28, ease: [0.3, 0.7, 0.4, 1] }}
        >
          {ch}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

export default function Plates({ value, width = 0, size = 'lg', label }) {
  const text = String(value);
  const chars = text.split('');
  const blanks = Math.max(0, width - chars.filter((c) => c !== '.').length);
  return (
    <span className={`plates plates-${size}`}>
      <span className="sr-only">{label ? `${label} ${text}` : text}</span>
      <span className="plates-row" aria-hidden="true">
        {Array.from({ length: blanks }, (_, i) => (
          <span key={`b${i}`} className="plate plate-blank" />
        ))}
        {chars.map((c, i) => (
          // key from the right, so a new tens plate appears without re-flipping the units
          <Plate key={chars.length - i} ch={c} />
        ))}
      </span>
    </span>
  );
}
