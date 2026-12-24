import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { useAuth } from './lib/auth.jsx';
import { useMatch } from './lib/useMatch.js';
import { spokenBall } from './lib/cricket.js';
import Scoreboard from './components/Scoreboard.jsx';
import OverStrip from './components/OverStrip.jsx';
import WagonWheel from './components/WagonWheel.jsx';
import Burst from './components/Burst.jsx';
import Feed from './components/Feed.jsx';
import PredictPanel from './components/PredictPanel.jsx';
import Chat from './components/Chat.jsx';
import Ask from './components/Ask.jsx';
import AuthSheet from './components/AuthSheet.jsx';

const MATCH_ID = 'demo';
const CONN_LABEL = { live: 'Live', connecting: 'Connecting', reconnecting: 'Reconnecting' };

function useWide() {
  const q = '(min-width: 1024px)';
  const [wide, setWide] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

function Tabs({ tabs, active, onChange }) {
  // Arrow keys move between tabs (WAI-ARIA tabs pattern).
  const onKey = (e) => {
    const i = tabs.findIndex((t) => t.id === active);
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      onChange(next.id);
      document.getElementById(`tab-${next.id}`)?.focus();
    }
  };
  return (
    <div className="tabs" role="tablist" aria-label="Match sections" onKeyDown={onKey}>
      {tabs.map((t) => (
        <button
          key={t.id}
          id={`tab-${t.id}`}
          role="tab"
          aria-selected={active === t.id}
          aria-controls={`panel-${t.id}`}
          tabIndex={active === t.id ? 0 : -1}
          className="tab"
          onClick={() => onChange(t.id)}
        >
          {t.label}
          {t.badge ? <span className="tab-badge">{t.badge}</span> : null}
          {active === t.id && <motion.span layoutId="tab-underline" className="tab-underline" />}
        </button>
      ))}
    </div>
  );
}

export default function App() {
  const { user, logout } = useAuth();
  const m = useMatch(MATCH_ID);
  const wide = useWide();
  const [tab, setTab] = useState('feed');
  const [auth, setAuth] = useState(null); // reason string when the sheet is open
  const current = m.balls.at(-1) ?? null;

  // The feed lives in its own column on desktop.
  useEffect(() => {
    if (wide && tab === 'feed') setTab('predict');
  }, [wide, tab]);

  const needAuth = (reason) => setAuth(reason || '');
  const tabs = [
    ...(wide ? [] : [{ id: 'feed', label: 'Live' }]),
    { id: 'predict', label: 'Predict', badge: m.match?.predictionOpen ? '•' : null },
    { id: 'chat', label: 'Chat' },
    { id: 'ask', label: 'Ask' },
  ];

  const panel = {
    feed: (
      <>
        <WagonWheel balls={m.balls} current={current} />
        <h2 className="section-title">Ball by ball</h2>
        <Feed balls={m.balls} commentary={m.commentary} />
      </>
    ),
    predict: m.match && <PredictPanel match={m.match} lastOver={m.lastOver} leaderboard={m.leaderboard} onNeedAuth={needAuth} />,
    chat: <Chat matchId={MATCH_ID} messages={m.chat} onSent={m.addChat} onNeedAuth={needAuth} />,
    ask: <Ask matchId={MATCH_ID} />,
  }[tab];

  return (
    <div className="app">
      <a className="skip" href="#main">
        Skip to match
      </a>
      <header className="top">
        <p className="brand">
          Krikbuzz<span className="brand-live">Live</span>
        </p>
        <p className={`conn conn-${m.conn}`} role="status">
          <span className="conn-dot" aria-hidden="true" />
          {CONN_LABEL[m.conn]}
        </p>
        {user ? (
          <button className="btn-ghost" onClick={logout} title={`Signed in as ${user.name}`}>
            Sign out
          </button>
        ) : (
          <button className="btn-ghost" onClick={() => needAuth('')}>
            Sign in
          </button>
        )}
      </header>

      {m.status === 'loading' && (
        <main id="main" className="state">
          <div className="skeleton board-skel" />
          <div className="skeleton strip-skel" />
          <p className="muted">Loading the match…</p>
        </main>
      )}

      {m.status === 'error' && (
        <main id="main" className="state">
          <h1 className="state-title">The match didn't load</h1>
          <p className="muted">{m.error} Check your connection, then try again.</p>
          <button className="btn btn-primary" onClick={() => location.reload()}>
            Try again
          </button>
        </main>
      )}

      {m.status === 'ready' && (
        <main id="main" className="layout">
          <h1 className="sr-only">{m.match.title}</h1>
          {/* One short spoken line per ball for screen readers */}
          <p className="sr-only" aria-live="polite">
            {current ? spokenBall(current) : ''}
          </p>
          <div className="col-board">
            <div className="board-wrap">
              <Scoreboard ball={current} match={m.match} />
              <Burst ball={current} />
            </div>
            <OverStrip balls={m.balls} current={current} />
            {/* On phones the wheel sits at the top of the Live tab, so Predict/Chat/Ask start above the fold */}
            {wide && <WagonWheel balls={m.balls} current={current} />}
          </div>
          {wide && (
            <section className="col-feed" aria-labelledby="feed-title">
              <h2 id="feed-title" className="section-title">
                Ball by ball
              </h2>
              <Feed balls={m.balls} commentary={m.commentary} />
            </section>
          )}
          <div className="col-side">
            <Tabs tabs={tabs} active={tab} onChange={setTab} />
            <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} className="panel" tabIndex={0}>
              {panel}
            </div>
          </div>
        </main>
      )}

      {auth !== null && <AuthSheet reason={auth} onClose={() => setAuth(null)} />}
    </div>
  );
}
