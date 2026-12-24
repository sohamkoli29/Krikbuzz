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

export function connectLive({ matchId, since, onBall, onEvent, onStatus }) {
  let lastSeq = since ?? null;
  let ws = null;
  let attempt = 0;
  let retryTimer = null;
  let closedByUs = false;

  function open() {
    clearTimeout(retryTimer);
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const params = new URLSearchParams({ matchId });
    if (lastSeq !== null) params.set('since', String(lastSeq));
    ws = new WebSocket(`${proto}://${location.host}/ws?${params}`);
    onStatus?.(attempt === 0 ? 'connecting' : 'reconnecting');

    ws.onopen = () => {
      attempt = 0;
      onStatus?.('live');
    };
    ws.onmessage = (e) => {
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
    ws.onclose = () => {
      if (closedByUs) return;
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
  return () => {
    closedByUs = true;
    clearTimeout(retryTimer);
    window.removeEventListener('online', retryNow);
    document.removeEventListener('visibilitychange', retryNow);
    ws?.close();
  };
}
