import { api } from './api';

/**
 * Pushes in this browser (web push): mentions, replies and alerts reach the phone or computer while the app is
 * closed. The service worker (/sw.js) shows them; it is registered with a scope no page has (/push/), so it controls
 * no page of the app. A phone needs the app added to its home screen first (iPhone and iPad).
 */

const SCOPE = '/push/';

export type PushState = 'unsupported' | 'denied' | 'on' | 'off';

export const pushSupported = (): boolean =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined';

/** Whether this browser can take pushes, was refused them, or takes them now. */
export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.getRegistration(SCOPE);
  return (await reg?.pushManager.getSubscription()) ? 'on' : 'off';
}

/** The worker once it runs: a subscription needs an active one. */
async function activeRegistration(): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.register('/sw.js', { scope: SCOPE });
  if (reg.active) return reg;
  const worker = reg.installing ?? reg.waiting;
  if (worker) {
    await new Promise<void>((resolve, reject) => {
      const done = () => {
        if (worker.state === 'activated') resolve();
        else if (worker.state === 'redundant') reject(new Error('The service worker could not start.'));
      };
      worker.addEventListener('statechange', done);
      done();
    });
  }
  return reg;
}

const keyBytes = (key: string): Uint8Array<ArrayBuffer> => {
  const text = atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (key.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(text.length));
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
};

const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => Boolean(a) && new Uint8Array(a!).every((x, i) => x === b[i]) && a!.byteLength === b.length;

/** Asks the browser, subscribes it with the installation's key and tells the server; 'denied' when the person said no. */
export async function turnPushOn(): Promise<PushState> {
  const { key } = await api.pushKey();
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const reg = await activeRegistration();
  const wanted = keyBytes(key);
  let sub = await reg.pushManager.getSubscription();
  // Subscribed with another key (an installation that made a new pair): again, with this one.
  if (sub && !sameKey(sub.options.applicationServerKey, wanted)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted });
  await api.savePush(sub.toJSON());
  return 'on';
}

/** Stops pushes to this browser, for the person signed in (turned off, or signing out). */
export async function turnPushOff(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  const reg = await navigator.serviceWorker.getRegistration(SCOPE);
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await api.removePush(sub.endpoint).catch(() => undefined);
    await sub.unsubscribe().catch(() => false);
  }
  return Notification.permission === 'denied' ? 'denied' : 'off';
}

/** Where a click on a push leads: an app's path and the team it happened in, from the worker's message or /push/open. */
export function pushedPlace(data: unknown): { href: string; team: string } | null {
  if (!data || typeof data !== 'object') return null;
  const { href, team } = data as { href?: unknown; team?: unknown };
  if (typeof href !== 'string' || !href.startsWith('/') || href.startsWith('//') || href.startsWith('/\\')) return null;
  return { href, team: typeof team === 'string' ? team : '' };
}
