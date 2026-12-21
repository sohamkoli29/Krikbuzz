// Client side of the reconnect replay.
// - Remembers the last seq it has seen.
// - On reconnect, asks the server for everything after that seq.
// - Drops any ball it has already seen (seq <= lastSeq).
// - Retries with exponential backoff plus jitter (so 50k fans don't all
//   reconnect in the same millisecond after a network blip).

export function connectLive({ matchId, since, onBall, onEvent, onStatus }) {
  let lastSeq = since;
  let ws = null;
  let attempt = 0;
  let retryTimer = null;
  let closedByUs = false;

  function open() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const params = new URLSearchParams({ matchId });
    if (lastSeq !== null && lastSeq !== undefined) params.set('since', String(lastSeq));
    ws = new WebSocket(`${proto}://${location.host}/ws?${params}`);
    onStatus?.(attempt === 0 ? 'connecting' : 'reconnecting');

    ws.onopen = () => {
      attempt = 0;
      onStatus?.('live');
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === 'ball') {
        if (lastSeq !== null && msg.seq <= lastSeq) return; // duplicate
        lastSeq = msg.seq;
        onBall(msg);
      } else {
        onEvent?.(msg);
      }
    };
    ws.onclose = () => {
      if (closedByUs) return;
      onStatus?.('reconnecting');
      const delay = Math.min(10_000, 500 * 2 ** attempt) * (0.5 + Math.random() / 2);
      attempt += 1;
      retryTimer = setTimeout(open, delay);
    };
  }

  open();
  return () => {
    closedByUs = true;
    clearTimeout(retryTimer);
    ws?.close();
  };
}
