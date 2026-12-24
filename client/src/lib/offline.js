// Offline scorecard (PWA bonus). After each ball we keep a small copy of the
// match in localStorage. With no network, the app shows that copy with the
// time it was saved, and says plainly that it is not live.
const key = (matchId) => `krikbuzz.snapshot.${matchId}`;
const KEEP = 40; // balls: enough for this over, the wagon wheel and the feed

export function saveSnapshot(matchId, { match, balls, commentary, summaries }) {
  try {
    const kept = balls.slice(-KEEP);
    const lines = Object.fromEntries(kept.filter((b) => commentary[b.seq]).map((b) => [b.seq, commentary[b.seq]]));
    localStorage.setItem(key(matchId), JSON.stringify({ match, balls: kept, commentary: lines, summaries, savedAt: new Date().toISOString() }));
  } catch {
    /* storage full or blocked: offline view is a nice-to-have */
  }
}

export function loadSnapshot(matchId) {
  try {
    const s = JSON.parse(localStorage.getItem(key(matchId)));
    return s?.balls?.length ? s : null;
  } catch {
    return null;
  }
}
