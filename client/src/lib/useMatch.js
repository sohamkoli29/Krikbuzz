// All live state for one match, in one reducer:
// REST snapshot first (match, leaderboard, chat), then the WebSocket keeps it current.
import { useEffect, useReducer, useRef, useState } from 'react';
import { api } from './api.js';
import { connectLive } from './liveSocket.js';
import { loadSnapshot, saveSnapshot } from './offline.js';

const KEEP_BALLS = 400; // enough for a whole innings plus the feed; older ones are dropped
// On first load the socket replays enough recent balls to rebuild the whole
// current innings (batter scores, wagon wheel): ~8.5 deliveries per over
// with wides and no-balls. 90 covers the default 3-over demo comfortably.
const replayBalls = (oversPerInnings) => Math.min(KEEP_BALLS, Math.max(90, Math.ceil((oversPerInnings ?? 0) * 8.5) + 20));

const initial = {
  status: 'loading', // loading | ready | offline | error
  error: null,
  conn: 'connecting', // connecting | live | reconnecting | offline
  match: null,
  balls: [],
  commentary: {},
  leaderboard: [],
  chat: [],
  lastOver: null,
  summaries: [],
  savedAt: null, // when status is 'offline': time of the saved scorecard
};

function reducer(state, a) {
  switch (a.type) {
    case 'init':
      return { ...state, status: 'ready', savedAt: null, balls: [], commentary: {}, match: a.match, leaderboard: a.leaderboard, chat: a.chat, summaries: a.summaries };
    case 'offline':
      // Saved scorecard from the last visit. Shown as "not live" by the UI.
      return { ...initial, status: 'offline', conn: 'offline', ...a.snapshot, savedAt: a.snapshot.savedAt };
    case 'summary':
      return { ...state, summaries: [a.summary, ...state.summaries.filter((x) => !(x.cycle === a.summary.cycle && x.innings === a.summary.innings))].slice(0, 2) };
    case 'error':
      return { ...state, status: 'error', error: a.error };
    case 'conn':
      return { ...state, conn: a.conn };
    case 'match':
      return { ...state, match: a.match };
    case 'ball': {
      const b = a.ball;
      let commentary = b.commentary ? { ...state.commentary, [b.seq]: b.commentary } : state.commentary;
      const balls = [...state.balls, b].slice(-KEEP_BALLS);
      // Drop lines for balls we no longer hold, so a tab left open for hours stays small.
      if (Object.keys(commentary).length > KEEP_BALLS + 50) {
        const first = balls[0].seq;
        commentary = Object.fromEntries(Object.entries(commentary).filter(([seq]) => Number(seq) >= first));
      }
      return { ...state, balls, commentary };
    }
    case 'commentary':
      return { ...state, commentary: { ...state.commentary, [a.seq]: a.text } };
    case 'leaderboard':
      return { ...state, leaderboard: a.leaderboard };
    case 'resync':
      // After a reconnect: chat and leaderboard sent while we were away.
      return { ...state, leaderboard: a.leaderboard, chat: a.chat, summaries: a.summaries };
    case 'chat':
      if (state.chat.some((m) => m.id === a.message.id)) return state; // own message: already added from the POST reply
      return { ...state, chat: [...state.chat, a.message].slice(-100) };
    case 'over':
      return { ...state, lastOver: a.over };
    default:
      return state;
  }
}

const AI_KEY = 'krikbuzz.aiCommentary';

export function useMatch(matchId) {
  const [state, dispatch] = useReducer(reducer, initial);
  // AI commentary is off by default (each AI line costs LLM quota); the
  // fan's choice is remembered on this device.
  const [aiCommentary, setAi] = useState(() => localStorage.getItem(AI_KEY) === 'on');
  const aiRef = useRef(aiCommentary);
  const live = useRef(null);
  const setAiCommentary = (on) => {
    setAi(on);
    aiRef.current = on;
    localStorage.setItem(AI_KEY, on ? 'on' : 'off');
    live.current?.setAiCommentary?.(on);
  };
  const lastBall = useRef(null);
  const [attempt, setAttempt] = useState(0); // bump to load again (back online)

  // Offline -> try again as soon as the browser says the network is back.
  useEffect(() => {
    if (state.status !== 'offline' && state.status !== 'error') return undefined;
    const retry = () => setAttempt((n) => n + 1);
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [state.status]);

  // Keep a small copy of the scorecard for offline use (the PWA bonus).
  useEffect(() => {
    if (state.status === 'ready' && state.match && state.balls.length) {
      saveSnapshot(matchId, { match: state.match, balls: state.balls, commentary: state.commentary, summaries: state.summaries });
    }
  }, [matchId, state.status, state.match, state.balls, state.commentary, state.summaries]);

  useEffect(() => {
    let stop = () => {};
    let cancelled = false;

    const refreshMatch = () =>
      api('/api/matches')
        .then((list) => {
          const m = list.find((x) => x.id === matchId);
          if (m && !cancelled) dispatch({ type: 'match', match: m });
        })
        .catch(() => {});

    (async () => {
      try {
        const [list, leaderboard, chat, sums] = await Promise.all([
          api('/api/matches'),
          api(`/api/matches/${matchId}/leaderboard`),
          api(`/api/matches/${matchId}/chat`),
          api(`/api/matches/${matchId}/summaries`).catch(() => ({ summaries: [] })),
        ]);
        const match = list.find((m) => m.id === matchId);
        if (!match) throw new Error('This match is not available.');
        if (cancelled) return;
        lastBall.current = null;
        dispatch({ type: 'init', match, leaderboard, chat: chat.messages, summaries: sums.summaries });

        stop = connectLive({
          matchId,
          aiCommentary: aiRef.current,
          since: Math.max(0, match.lastSeq - replayBalls(match.oversPerInnings)),
          onStatus: (conn) => dispatch({ type: 'conn', conn }),
          onReconnect: () => {
            refreshMatch();
            Promise.all([
              api(`/api/matches/${matchId}/leaderboard`),
              api(`/api/matches/${matchId}/chat`),
              api(`/api/matches/${matchId}/summaries`).catch(() => ({ summaries: [] })),
            ])
              .then(([lb, ch, sums]) => {
                if (!cancelled) dispatch({ type: 'resync', leaderboard: lb, chat: ch.messages, summaries: sums.summaries });
              })
              .catch(() => {});
          },
          onBall: (ball) => {
            const prev = lastBall.current;
            lastBall.current = ball;
            dispatch({ type: 'ball', ball });
            // A new over started: the prediction window has moved on.
            if (prev && (prev.over !== ball.over || prev.innings !== ball.innings || prev.cycle !== ball.cycle)) refreshMatch();
          },
          onEvent: (msg) => {
            if (msg.type === 'commentary') dispatch({ type: 'commentary', seq: msg.seq, text: msg.text });
            else if (msg.type === 'leaderboard') dispatch({ type: 'leaderboard', leaderboard: msg.leaderboard });
            else if (msg.type === 'chat') dispatch({ type: 'chat', message: msg });
            else if (msg.type === 'over') dispatch({ type: 'over', over: msg });
            else if (msg.type === 'summary') dispatch({ type: 'summary', summary: msg });
            if (msg.type === 'over' || msg.type === 'innings') refreshMatch();
          },
        });
        live.current = stop;
      } catch (err) {
        if (cancelled) return;
        // No network (TypeError from fetch, or the browser says offline):
        // show the saved scorecard, clearly marked as not live.
        const snapshot = loadSnapshot(matchId);
        const noNetwork = !navigator.onLine || err instanceof TypeError;
        if (noNetwork && snapshot) dispatch({ type: 'offline', snapshot });
        else dispatch({ type: 'error', error: err.message || 'Could not load the match.' });
      }
    })();

    return () => {
      cancelled = true;
      live.current = null;
      stop();
    };
  }, [matchId, attempt]);

  return { ...state, aiCommentary, setAiCommentary, addChat: (message) => dispatch({ type: 'chat', message }) };
}
