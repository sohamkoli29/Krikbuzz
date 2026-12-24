// Wicket alerts on the client, with browser APIs only (Push API + the
// service worker in public/sw.js). Needs HTTPS (localhost is allowed too).
import { api } from './api.js';

export const pushSupported = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;

// The VAPID public key arrives base64url; subscribe() wants raw bytes.
function keyBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function pushKey() {
  try {
    return (await api('/api/push/key')).publicKey;
  } catch {
    return null; // push not configured on the server
  }
}

async function registration() {
  return navigator.serviceWorker.getRegistration('/') ?? navigator.serviceWorker.register('/sw.js');
}

export async function currentSubscription() {
  const reg = await navigator.serviceWorker.getRegistration('/');
  return reg ? reg.pushManager.getSubscription() : null;
}

export async function enableAlerts(matchId, publicKey) {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notifications are blocked for this site. Allow them in the browser settings.');
  const reg = (await registration()) || (await navigator.serviceWorker.ready);
  const sub =
    (await reg.pushManager.getSubscription()) ||
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
  await api('/api/push/subscribe', { method: 'POST', body: { matchId, subscription: sub.toJSON() } });
  return sub;
}

export async function disableAlerts() {
  const sub = await currentSubscription();
  if (!sub) return;
  await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe();
}
