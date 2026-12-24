import { createCipheriv, createECDH, generateKeyPairSync, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import { importJWK, SignJWT, type JWK } from 'jose';
import type { SecretBox } from './crypto.js';
import type { Db } from './db.js';
import { commentWords } from './dashboards/comment-mail.js';
import { UserError } from './errors.js';
import { requeueStale, runNextJob, type JobHandler } from './jobs.js';
import { log } from './log.js';
import type { McpServices } from './mcp.js';
import { outboundFetch } from './outbound.js';
import { onPushQueued, PUSH_JOB } from './push-queue.js';
import type { NotificationKind, NotificationSubject } from './shared/api/notifications.js';
import { languageOf, toLanguage, type Language } from './shared/languages.js';

/**
 * Web push: the bell's mentions, replies and alerts reach a person's phone or computer while the app is closed.
 * A browser the person allows gives a subscription (its push service's address and two keys); a push is encrypted
 * for it (RFC 8291, aes128gcm) and signed with the installation's key pair (VAPID, RFC 8292), so only that browser
 * reads it and its push service takes it only from here. Each notification of those kinds becomes a job ('push')
 * that a background loop sends; a subscription its push service no longer knows (404, 410) is forgotten.
 */

/** Browsers one person may receive pushes on; the oldest goes when another comes. */
export const MAX_PUSH_DEVICES = 10;
/** A push its notification is older than this when its turn comes is not sent: it is no longer news. */
const STALE_MS = 60 * 60_000;
/** How long a push service keeps a push for a browser that is off (seconds). */
const TTL_SECONDS = 24 * 3600;
/** Longest text of a push: the encrypted record holds 4096 bytes. */
const MAX_TEXT = 300;

/**
 * The push services of the browsers people use: a subscription's address must be at one of them, so the server
 * never posts to an address someone made up. Chrome, Edge and Android (FCM), Firefox (Mozilla), Safari (Apple),
 * Windows (WNS).
 */
const PUSH_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'];
const PUSH_HOST_ENDINGS = ['.push.services.mozilla.com', '.push.apple.com', '.notify.windows.com'];

/** A subscription's address when it is one of a browser push service's (https, no credentials); null otherwise. */
export function pushEndpoint(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 1000) return null;
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  return PUSH_HOSTS.includes(host) || PUSH_HOST_ENDINGS.some((end) => host.endsWith(end)) ? u.toString() : null;
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64url');

/** A browser's keys: its P-256 public key (uncompressed, 65 bytes) and the 16-byte secret, base64url. */
function receiverKeys(p256dh: unknown, auth: unknown): { publicKey: Buffer; auth: Buffer } | null {
  if (typeof p256dh !== 'string' || typeof auth !== 'string' || p256dh.length > 200 || auth.length > 100) return null;
  const publicKey = Buffer.from(p256dh, 'base64url');
  const secret = Buffer.from(auth, 'base64url');
  return publicKey.length === 65 && publicKey[0] === 4 && secret.length === 16 ? { publicKey, auth: secret } : null;
}

/**
 * A push's body encrypted for one browser (RFC 8291 with aes128gcm, RFC 8188): a header (salt, record size, the
 * sender's one-time public key) and one record. `fixed` gives the salt and the sender's private key, for tests.
 */
export function encryptPush(plaintext: Uint8Array, p256dh: string, auth: string, fixed?: { salt: Buffer; senderPrivateKey: Buffer }): Buffer {
  const to = receiverKeys(p256dh, auth);
  if (!to) throw new Error('A push subscription with keys that are not a browser’s.');
  if (plaintext.length > 3900) throw new Error('A push of more than 3900 bytes.');
  const ecdh = createECDH('prime256v1');
  if (fixed) ecdh.setPrivateKey(fixed.senderPrivateKey);
  else ecdh.generateKeys();
  const sender = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(to.publicKey);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), to.publicKey, sender]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, to.auth, keyInfo, 32));
  const salt = fixed?.salt ?? randomBytes(16);
  const key = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const cipher = createCipheriv('aes-128-gcm', key, nonce);
  // One record, the last: the text and its delimiter (2).
  const record = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(plaintext), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header[20] = sender.length;
  return Buffer.concat([header, sender, record]);
}

/** The installation's key pair: the public key as browsers take it (base64url, uncompressed) and the private one. */
export interface VapidKeys {
  publicKey: string;
  privateKey: JWK;
}

/** The installation's push key pair, made and kept (sealed) the first time it is needed. */
export async function vapidKeys(db: Db, box: SecretBox): Promise<VapidKeys> {
  const read = async () => (await db.query<{ public_key: string; private_key: string }>('SELECT public_key, private_key FROM web_push_keys WHERE id = 1'))[0];
  let row = await read();
  if (!row) {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = privateKey.export({ format: 'jwk' });
    const publicKey = b64(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')]));
    // Two processes at once: the first one's pair is kept.
    await db.query('INSERT INTO web_push_keys (id, public_key, private_key) VALUES (1, $1, $2) ON CONFLICT (id) DO NOTHING', [publicKey, box.seal(JSON.stringify(jwk))]);
    row = await read();
  }
  return { publicKey: row!.public_key, privateKey: JSON.parse(box.open(row!.private_key)) as JWK };
}

/** The Authorization header of a push to this address: a token for its push service, signed with the installation's key. */
export async function vapidAuthorization(endpoint: string, keys: VapidKeys, contact: string): Promise<string> {
  const token = await new SignJWT({})
    .setProtectedHeader({ typ: 'JWT', alg: 'ES256' })
    .setAudience(new URL(endpoint).origin)
    .setExpirationTime('12h')
    .setSubject(contact)
    .sign(await importJWK(keys.privateKey, 'ES256'));
  return `vapid t=${token}, k=${keys.publicKey}`;
}

/**
 * Who a push service may contact about this installation's pushes (VAPID's "sub"): its address when it is https.
 * Some push services refuse a push without one, so an installation on plain http names a placeholder.
 */
const contactOf = (publicUrl: string) => (/^https:\/\//i.test(publicUrl) ? publicUrl.replace(/\/+$/, '') : 'mailto:push@localhost.invalid');

/** Keeps a browser's subscription for a person; the same browser signed in as someone else becomes theirs. */
export async function savePushSubscription(db: Db, userId: string, input: { endpoint: unknown; p256dh: unknown; auth: unknown }): Promise<void> {
  const endpoint = pushEndpoint(input.endpoint);
  if (!endpoint) throw new UserError('This browser’s push address is not one of a browser push service.', 'invalid', 'push.endpoint');
  if (!receiverKeys(input.p256dh, input.auth)) throw new UserError('This browser’s push keys are not valid.', 'invalid', 'push.keys');
  await db.query(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, created_at = now()`,
    [randomUUID(), userId, endpoint, input.p256dh, input.auth],
  );
  await db.query(
    `DELETE FROM push_subscriptions WHERE user_id = $1 AND id NOT IN (SELECT id FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2)`,
    [userId, MAX_PUSH_DEVICES],
  );
}

/** Forgets a browser's subscription of a person (turned off there, or signing out). */
export async function removePushSubscription(db: Db, userId: string, endpoint: unknown): Promise<boolean> {
  if (typeof endpoint !== 'string') return false;
  return (await db.query('DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2 RETURNING id', [userId, endpoint])).length > 0;
}

/** How many browsers a person receives pushes on. */
export async function pushDevices(db: Db, userId: string): Promise<number> {
  const [row] = await db.query<{ n: string | number }>('SELECT count(*) AS n FROM push_subscriptions WHERE user_id = $1', [userId]);
  return Number(row?.n ?? 0);
}

/** A push as the service worker shows it: its words in the person's language, where it leads, and what it replaces. */
export interface PushMessage {
  title: string;
  body: string;
  /** The app's path it opens. */
  href: string;
  /** A newer push with the same tag replaces this one on the device. */
  tag: string;
  /** The team it happened in (organization/team): the app switches to it before opening href. */
  team: string;
}

const clipText = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 1)}…` : s);

/** What a notification says as a push: a mention or a reply in the words of its email, an alert in its own sentence. */
export function pushMessage(kind: NotificationKind, subject: NotificationSubject, language: Language, id: string, team: string): PushMessage | null {
  const href = typeof subject.href === 'string' && subject.href.startsWith('/') && !subject.href.startsWith('//') ? subject.href : '/';
  if (kind === 'comment.mention' || kind === 'comment.reply') {
    const words = commentWords(language, kind === 'comment.mention' ? 'mention' : 'reply', subject['who'] ?? '', subject['title'] ?? '', subject['block'] ?? '');
    return { title: clipText(words.headline), body: clipText(words.on), href, tag: `comment-${id}`, team };
  }
  if (kind === 'alert.fired') {
    const sentence = subject['sentence'] ?? '';
    return { title: clipText(sentence ? `⚠ ${sentence}` : (subject['title'] ?? '')), body: clipText(subject['title'] ?? ''), href, tag: `alert-${href}`, team };
  }
  return null;
}

/** Sends one push to each of a person's browsers; forgets those their push service no longer knows. */
async function sendToDevices(services: McpServices, userId: string, message: PushMessage, signal: AbortSignal): Promise<{ sent: number; gone: number; failed: number }> {
  const devices = await services.db.query<{ id: string; endpoint: string; p256dh: string; auth: string }>('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1', [userId]);
  const out = { sent: 0, gone: 0, failed: 0 };
  if (!devices.length) return out;
  const keys = await vapidKeys(services.db, services.pool.box);
  const plaintext = Buffer.from(JSON.stringify(message));
  for (const d of devices) {
    // Checked again: a row written before the list of push services was what it is now is not posted to.
    if (!pushEndpoint(d.endpoint)) {
      await services.db.query('DELETE FROM push_subscriptions WHERE id = $1', [d.id]);
      out.gone++;
      continue;
    }
    try {
      const res = await outboundFetch(d.endpoint, {
        method: 'POST',
        headers: {
          authorization: await vapidAuthorization(d.endpoint, keys, contactOf(services.publicUrl)),
          'content-encoding': 'aes128gcm',
          'content-type': 'application/octet-stream',
          ttl: String(TTL_SECONDS),
          urgency: 'high',
        },
        body: new Uint8Array(encryptPush(plaintext, d.p256dh, d.auth)),
        redirect: 'manual',
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      });
      await res.arrayBuffer().catch(() => undefined);
      if (res.status === 404 || res.status === 410) {
        await services.db.query('DELETE FROM push_subscriptions WHERE id = $1', [d.id]);
        out.gone++;
      } else if (res.ok) {
        await services.db.query('UPDATE push_subscriptions SET last_sent_at = now() WHERE id = $1', [d.id]);
        out.sent++;
      } else {
        log.warn('push', 'A push service refused a push', { status: res.status, host: new URL(d.endpoint).hostname });
        out.failed++;
      }
    } catch (err) {
      log.warn('push', 'A push could not be sent', { host: new URL(d.endpoint).hostname, error: err instanceof Error ? err.message : String(err) });
      out.failed++;
    }
  }
  return out;
}

/** One notification's push, as a job: to each browser of the person it is for, if it is still news. */
export function pushJob(locale: string): JobHandler<McpServices> {
  return {
    kind: PUSH_JOB,
    concurrency: 4,
    timeoutMs: 2 * 60_000,
    // Never twice: a browser that got it would show it again.
    maxAttempts: 1,
    backoffMs: () => 0,
    async run(services, job, signal) {
      const [n] = await services.db.query<{
        user_id: string;
        kind: NotificationKind;
        subject: NotificationSubject;
        created_at: Date | string;
        read_at: Date | string | null;
        language: string | null;
        team: string;
      }>(
        `SELECT n.user_id, n.kind, n.subject, n.created_at, n.read_at, u.language, o.slug || '/' || t.slug AS team
           FROM notifications n JOIN users u ON u.id = n.user_id JOIN teams t ON t.id = n.team_id JOIN organizations o ON o.id = t.organization_id
          WHERE n.id = $1`,
        [job.subjectId],
      );
      // Gone, already read in the app, or old: nothing to tell.
      if (!n || n.read_at !== null || Date.now() - new Date(n.created_at).getTime() > STALE_MS) return { skipped: true };
      const message = pushMessage(n.kind, n.subject, toLanguage(n.language) ?? languageOf(locale), job.subjectId!, n.team);
      if (!message) return { skipped: true };
      return sendToDevices(services, n.user_id, message, signal);
    },
  };
}

/** Sends the pushes waiting, every few seconds and as soon as one is queued in this process. */
export function startPush(services: McpServices, locale: string, everyMs = 10_000): NodeJS.Timeout {
  const handler = pushJob(locale);
  let running = false;
  let again = false;
  const once = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      // A push whose process stopped is given up: never sent twice.
      await requeueStale(services.db, [handler]);
      do {
        again = false;
        // Each place takes the next push as soon as its own is sent.
        await Promise.all(
          Array.from({ length: handler.concurrency }, async () => {
            while (await runNextJob(services.db, services, handler));
          }),
        );
      } while (again);
    } catch (err) {
      log.error('push', 'Sending pushes failed', err);
    } finally {
      running = false;
    }
  };
  onPushQueued(() => void once());
  const timer = setInterval(() => void once(), everyMs);
  timer.unref();
  return timer;
}
