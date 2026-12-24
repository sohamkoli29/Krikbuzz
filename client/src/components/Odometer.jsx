// Rolling digits, like a stadium board. Each digit is a column 0-9 that
// slides (transform only, so it's cheap) to the new value.
import { motion } from 'motion/react';

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

function Digit({ value }) {
  return (
    <span className="odo-digit">
      <motion.span
        className="odo-col"
        initial={false}
        animate={{ y: `${-value * 10}%` }}
        transition={{ type: 'spring', stiffness: 220, damping: 26 }}
      >
        {DIGITS.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </motion.span>
    </span>
  );
}

export default function Odometer({ value }) {
  const chars = String(value).split('');
  return (
    // The visible digits are decorative; screen readers get the plain number.
    <span className="odo">
      <span className="sr-only">{value}</span>
      <span aria-hidden="true" className="odo-digits">
        {chars.map((c, i) => (
          // key from the right, so "9" -> "10" keeps the units column in place
          <Digit key={chars.length - i} value={Number(c)} />
        ))}
      </span>
    </span>
  );
}
