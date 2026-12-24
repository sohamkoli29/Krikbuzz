// Bell in the header: turns wicket alerts on or off. Hidden when the
// browser can't do push or the server has no VAPID keys.
import { useEffect, useState } from 'react';
import { currentSubscription, disableAlerts, enableAlerts, pushKey, pushSupported } from '../lib/push.js';

export default function AlertsButton({ matchId, onMessage }) {
  const [key, setKey] = useState(null);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!pushSupported()) return;
    pushKey().then(setKey);
    currentSubscription().then((s) => setOn(Boolean(s))).catch(() => {});
  }, []);

  if (!key) return null;

  async function toggle() {
    setBusy(true);
    try {
      if (on) {
        await disableAlerts();
        setOn(false);
        onMessage('Wicket alerts are off.');
      } else {
        await enableAlerts(matchId, key);
        setOn(true);
        onMessage('Wicket alerts are on. You will get a notification for every wicket, even with this tab closed.');
      }
    } catch (err) {
      onMessage(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      className={`icon-btn ${on ? 'is-on' : ''}`}
      onClick={toggle}
      disabled={busy}
      aria-pressed={on}
      aria-label={on ? 'Turn off wicket alerts' : 'Turn on wicket alerts'}
      title={on ? 'Wicket alerts on' : 'Get wicket alerts'}
    >
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <path
          d="M12 3a6 6 0 0 0-6 6v3.5L4.5 16h15L18 12.5V9a6 6 0 0 0-6-6Zm-2 15a2 2 0 0 0 4 0"
          fill={on ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}
