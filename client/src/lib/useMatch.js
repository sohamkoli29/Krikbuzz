// All live state for one match, in one reducer:
// REST snapshot first (match, leaderboard, chat), then the WebSocket keeps it current.
import { useEffect, useReducer, useRef } from 'react';
import { api } from './api.js';
import { connectLive } from './liveSocket.js';

const KEEP_BALLS = 150; // enough for a whole innings plus the feed; older ones are dropped
const REPLAY_BALLS = 90; // on first load, ask the socket to replay this many recent balls

const initial = {
  status: 'loading', // loading | ready | error
  error: null,
  conn: 'connecting', // connecting | live | reconnecting
  match: null,
  balls: [],
  commentary: {},
  leaderboard: [],
  chat: [],
  lastOver: null,
};

function reducer(state, a) {
  switch (a.type) {
    case 'init':
      return { ...state, status: 'ready', match: a.match, leaderboard: a.leaderboard, chat: a.chat };
    case 'error':
      return { ...state, status: 'error', error: a.error };
    case 'conn':
      return { ...state, conn: a.conn };
    case 'match':
      return { ...state, match: a.match };
    case 'ball': {
      const b = a.ball;
      const commentary = b.commentary ? { ...state.commentary, [b.seq]: b.commentary } : state.commentary;
      return { ...state, balls: [...state.balls, b].slice(-KEEP_BALLS), commentary };
    }
    case 'commentary':
      return { ...state, commentary: { ...state.commentary, [a.seq]: a.text } };
    case 'leaderboard':
      return { ...state, leaderboard: a.leaderboard };
    case 'chat':
      if (state.chat.some((m) => m.id === a.message.id)) return state; // own message: already added from the POST reply
      return { ...state, chat: [...state.chat, a.message].slice(-100) };
    case 'over':
      return { ...state, lastOver: a.over };
    default:
      return state;
  }
}

export function useMatch(matchId) {
  const [state, dispatch] = useReducer(reducer, initial);
  const lastBall = useRef(null);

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
        const [list, leaderboard, chat] = await Promise.all([
          api('/api/matches'),
          api(`/api/matches/${matchId}/leaderboard`),
          api(`/api/matches/${matchId}/chat`),
        ]);
        const match = list.find((m) => m.id === matchId);
        if (!match) throw new Error('This match is not available.');
        if (cancelled) return;
        dispatch({ type: 'init', match, leaderboard, chat: chat.messages });

        stop = connectLive({
          matchId,
          since: Math.max(0, match.lastSeq - REPLAY_BALLS),
          onStatus: (conn) => dispatch({ type: 'conn', conn }),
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
            if (msg.type === 'over' || msg.type === 'innings') refreshMatch();
          },
        });
      } catch (err) {
        if (!cancelled) dispatch({ type: 'error', error: err.message || 'Could not load the match.' });
      }
    })();

    return () => {
      cancelled = true;
      stop();
    };
  }, [matchId]);

  return { ...state, addChat: (message) => dispatch({ type: 'chat', message }) };
}
