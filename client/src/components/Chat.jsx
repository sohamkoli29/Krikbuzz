// Fan chat. Messages arrive over the socket; sending is a POST so the server
// can rate-limit (429) and moderate (422) before anyone else sees it.
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';

const MAX = 280;
const time = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export default function Chat({ matchId, messages, onSent, onNeedAuth }) {
  const { user, token, logout } = useAuth();
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const [waitUntil, setWaitUntil] = useState(0);
  const [now, setNow] = useState(Date.now());
  const listRef = useRef(null);
  const stick = useRef(true);

  // Keep the newest message in view, unless the fan scrolled up to read.
  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  // Countdown after a 429.
  useEffect(() => {
    if (waitUntil <= Date.now()) return undefined;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [waitUntil]);
  const waitSec = Math.max(0, Math.ceil((waitUntil - now) / 1000));

  async function send(e) {
    e.preventDefault();
    if (!user) return onNeedAuth('Sign in to chat with other fans.');
    const body = text.trim();
    if (!body || waitSec) return;
    setError(null);
    try {
      const { message } = await api(`/api/matches/${matchId}/chat`, { method: 'POST', token, body: { text: body } });
      onSent(message);
      setText('');
      stick.current = true;
    } catch (err) {
      if (err.status === 429) {
        setWaitUntil(Date.now() + (err.body?.retryAfterMs ?? 3000));
        setNow(Date.now());
        setError('Slow down a little: 5 messages per 10 seconds.');
      } else if (err.status === 422) {
        setError('That message was blocked. Keep it friendly and about the game.');
      } else if (err.status === 401) {
        logout(); // the saved token is no longer valid: don't keep showing "signed in"
        onNeedAuth('Your session expired. Sign in again to chat.');
      } else setError(err.message);
    }
  }

  return (
    <div className="chat">
      <ol
        className="chat-list"
        ref={listRef}
        aria-label="Fan chat"
        aria-live="polite"
        aria-relevant="additions"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {messages.length === 0 && <li className="empty">The stands are quiet. Say something about the last over.</li>}
        {messages.map((m) => (
          <li key={m.id} className={`msg ${m.user.id === user?.id ? 'is-mine' : ''}`}>
            <span className="msg-plate" aria-hidden="true">
              {(m.user.name || '?').trim().charAt(0).toUpperCase()}
            </span>
            <div className="msg-body">
              <p className="msg-meta">
                <strong>{m.user.name}</strong> <time dateTime={m.ts}>{time(m.ts)}</time>
              </p>
              <p className="msg-text">{m.text}</p>
            </div>
          </li>
        ))}
      </ol>
      <form className="chat-form" onSubmit={send}>
        <label className="sr-only" htmlFor="chat-input">
          Message
        </label>
        <input
          id="chat-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={MAX}
          placeholder={user ? 'Message the crowd' : 'Sign in to chat'}
          onFocus={() => !user && onNeedAuth('Sign in to chat with other fans.')}
          autoComplete="off"
        />
        <button className="btn btn-primary" disabled={!text.trim() || waitSec > 0}>
          {waitSec ? `Wait ${waitSec}s` : 'Send'}
        </button>
      </form>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
