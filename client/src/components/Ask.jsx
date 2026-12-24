// Ask the match: questions answered from the stored balls. The badge says
// where the answer came from (AI worded it from computed facts, a rule
// answered it, or it was out of scope).
import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api } from '../lib/api.js';

const SUGGESTIONS = ['What is the score?', 'Who is the top scorer?', 'How many sixes so far?', 'What is the required run rate?', 'Who has taken wickets?'];

const SOURCE = { ai: 'Worded by AI from match facts', rules: 'Computed from the scorecard', refusal: 'Outside the match data' };

export default function Ask({ matchId }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function ask(question) {
    const text = question.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api(`/api/matches/${matchId}/ask`, { method: 'POST', body: { question: text } });
      setItems((xs) => [{ id: Date.now(), question: text, ...res }, ...xs].slice(0, 8));
      setQ('');
    } catch (err) {
      setError(err.status === 429 ? 'Lots of questions right now. Try again in a few seconds.' : err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ask">
      <form
        className="ask-form"
        onSubmit={(e) => {
          e.preventDefault();
          ask(q);
        }}
      >
        <label htmlFor="ask-input" className="ask-label">
          Ask anything about this match
        </label>
        <div className="ask-row">
          <input id="ask-input" value={q} onChange={(e) => setQ(e.target.value)} maxLength={300} placeholder="Who has hit the most fours?" autoComplete="off" />
          <button className="btn btn-primary" disabled={busy || !q.trim()}>
            {busy ? 'Checking…' : 'Ask'}
          </button>
        </div>
      </form>
      <div className="suggest" role="group" aria-label="Example questions">
        {SUGGESTIONS.map((s) => (
          <button key={s} className="suggest-chip" onClick={() => ask(s)} disabled={busy}>
            {s}
          </button>
        ))}
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <ol className="answers" aria-live="polite">
        <AnimatePresence initial={false}>
          {items.map((it) => (
            <motion.li key={it.id} className="answer" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
              <p className="answer-q">{it.question}</p>
              <p className="answer-a">{it.answer}</p>
              <p className={`answer-src src-${it.source}`}>{SOURCE[it.source] ?? it.source}</p>
            </motion.li>
          ))}
        </AnimatePresence>
      </ol>
      {items.length === 0 && <p className="empty">Answers only use what has happened in this match. No guesses, no outside stats.</p>}
    </div>
  );
}
