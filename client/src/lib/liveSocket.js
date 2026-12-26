// Client side of the reconnect replay.
//
// - lastSeq: the highest ball seq this client has shown.
// - On every (re)connect it asks for /ws?since=lastSeq, so the server replays
//   exactly the balls it missed, in order, before the live ones.
// - Duplicate guard: a ball with seq <= lastSeq is dropped. That covers the
//   overlap the server's subscribe-then-replay can create, and a ball that
//   arrives twice around a reconnect.
// - Backoff: 0.5 s, 1 s, 2 s, 4 s ... capped at 10 s, each multiplied by a
//   random 0.5–1.0 ("jitter"), so thousands of fans who lost signal together
//   don't all reconnect in the same instant.
// - When the tab comes back online / visible it retries at once.
// - Watchdog: a ball comes every ~2 s, so 20 s of silence on an "open"
//   socket means the connection died quietly (phone changed network, a
//   proxy dropped it). Browsers can't see the server's pings, so we close
//   it ourselves and reconnect; the replay fills in what was missed.
// - onReconnect: balls are replayed by the server, but chat and the
//   leaderboard are not, so the caller reloads those after a reconnect.

const SILENCE_MS = 20_000;

export function connectLive({ matchId, since, onBall, onEvent, onStatus, onReconnect, aiCommentary = false }) {
  let wantAi = aiCommentary; // sent to the server on every (re)connect
  let lastSeq = since ?? null;
  let ws = null;
  let attempt = 0;
  let retryTimer = null;
  let closedByUs = false;
  let everOpened = false;
  let lastMessageAt = Date.now();

  const watchdog = setInterval(() => {
    if (ws?.readyState === WebSocket.OPEN && Date.now() - lastMessageAt > SILENCE_MS) ws.close();
  }, 5_000);

  function open() {
    clearTimeout(retryTimer);
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const params = new URLSearchParams({ matchId });
    if (lastSeq !== null) params.set('since', String(lastSeq));
    ws = new WebSocket(`${proto}://${location.host}/ws?${params}`);
    onStatus?.(attempt === 0 ? 'connecting' : 'reconnecting');

    ws.onopen = () => {
      attempt = 0;
      if (wantAi) ws.send(JSON.stringify({ type: 'prefs', aiCommentary: true }));
      lastMessageAt = Date.now();
      onStatus?.('live');
      if (everOpened) onReconnect?.();
      everOpened = true;
    };
    ws.onmessage = (e) => {
      lastMessageAt = Date.now();
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (msg.type === 'ball') {
        if (lastSeq !== null && msg.seq <= lastSeq) return; // already shown
        lastSeq = msg.seq;
        onBall(msg);
      } else {
        onEvent?.(msg);
      }
    };
    const socket = ws;
    ws.onclose = () => {
      // A watchdog close can fire after a newer socket was opened: ignore it.
      if (closedByUs || socket !== ws) return;
      onStatus?.(navigator.onLine ? 'reconnecting' : 'offline');
      const delay = Math.min(10_000, 500 * 2 ** attempt) * (0.5 + Math.random() / 2);
      attempt += 1;
      retryTimer = setTimeout(open, delay);
    };
  }

  // Back online or tab visible again: don't wait for the backoff timer.
  const retryNow = () => {
    if (!closedByUs && ws && ws.readyState === WebSocket.CLOSED) open();
  };
  window.addEventListener('online', retryNow);
  document.addEventListener('visibilitychange', retryNow);

  open();
  const stop = () => {
    closedByUs = true;
    clearTimeout(retryTimer);
    clearInterval(watchdog);
    window.removeEventListener('online', retryNow);
    document.removeEventListener('visibilitychange', retryNow);
    ws?.close();
  };
  // Switch AI commentary on or off without reconnecting.
  stop.setAiCommentary = (on) => {
    wantAi = on;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'prefs', aiCommentary: on }));
  };
  return stop;
}
