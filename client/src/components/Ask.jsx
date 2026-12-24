// Ask the match: questions answered from the stored balls. The badge says
// where the answer came from (AI worded it from computed facts, a rule
// answered it, or it was out of scope).
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api } from '../lib/api.js';

const SUGGESTIONS = ['What is the score?', 'Who is the top scorer?', 'How many sixes so far?', 'What is the required run rate?', 'Who has taken wickets?'];

const SOURCE = { ai: 'Worded by AI from match facts', rules: 'Computed from the scorecard', refusal: 'Outside the match data' };

// Voice "Ask the match" (bonus): the browser's own speech recognition
// (Web Speech API, Chrome / Edge / Safari). Hidden where it is missing.
const Recognition = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

function speak(text) {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-IN';
  window.speechSynthesis.speak(u);
}

export default function Ask({ matchId }) {
  const [q, setQ] = useState('');
  const [listening, setListening] = useState(false);
  const rec = useRef(null);
  useEffect(() => () => rec.current?.abort(), []);
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  function listen() {
    if (listening) return rec.current?.stop();
    const r = new Recognition();
    r.lang = 'en-IN';
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.onresult = (e) => {
      const said = Array.from(e.results).map((x) => x[0].transcript).join('');
      setQ(said);
      if (e.results[e.results.length - 1].isFinal) ask(said, { voice: true });
    };
    r.onerror = (e) => {
      setError(
        e.error === 'not-allowed'
          ? 'Microphone access is blocked. Allow it in the browser to ask by voice.'
          : e.error === 'no-speech'
            ? "Didn't catch that. Tap the mic and ask again."
            : 'Voice input stopped. You can type the question instead.',
      );
    };
    r.onend = () => setListening(false);
    rec.current = r;
    setError(null);
    setListening(true);
    r.start();
  }

  async function ask(question, { voice = false } = {}) {
    const text = question.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api(`/api/matches/${matchId}/ask`, { method: 'POST', body: { question: text } });
      setItems((xs) => [{ id: Date.now(), question: text, ...res }, ...xs].slice(0, 8));
      setQ('');
      if (voice) speak(res.answer); // asked out loud -> answered out loud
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
          <input id="ask-input" value={q} onChange={(e) => setQ(e.target.value)} maxLength={300} placeholder={listening ? 'Listening…' : 'Who has hit the most fours?'} autoComplete="off" />
          {Recognition && (
            <button
              type="button"
              className={`icon-btn mic ${listening ? 'is-on' : ''}`}
              onClick={listen}
              aria-pressed={listening}
              aria-label={listening ? 'Stop listening' : 'Ask by voice'}
              title="Ask by voice"
            >
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                <rect x="9" y="3" width="6" height="11" rx="3" fill={listening ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" />
                <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </button>
          )}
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
      {listening && (
        <p className="muted" aria-live="polite">
          Listening. Ask your question, then pause.
        </p>
      )}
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
