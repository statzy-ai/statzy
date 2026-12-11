import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hono } from 'hono';
import { decodeProtectedHeader, importJWK, jwtVerify } from 'jose';
import { createApp } from '../src/app.js';
import { authenticate, type Principal } from '../src/auth.js';
import { runNextJob } from '../src/jobs.js';
import { notify, setNotificationPref } from '../src/notifications.js';
import { encryptPush, pushEndpoint, pushJob, pushMessage, vapidAuthorization, vapidKeys } from '../src/push.js';
import { PUSH_JOB } from '../src/push-queue.js';
import { buildWorld, PASSWORD, type World } from './helpers.js';
import { TestClient } from './support/http.js';

/** Web push: a browser a person allows gets the bell's mentions, replies and alerts, encrypted for it and signed. */

const sent = vi.hoisted(() => ({ calls: [] as { url: string; init: RequestInit }[], status: 201 }));
vi.mock('../src/outbound.js', async (original) => ({
  ...(await original<typeof import('../src/outbound.js')>()),
  outboundFetch: vi.fn(async (url: string, init: RequestInit) => {
    sent.calls.push({ url, init });
    return new Response(null, { status: sent.status });
  }),
}));

let world: World;
let app: Hono;
const who: Record<string, Principal> = {};

class Browser extends TestClient {
  constructor() {
    super(() => app);
  }
}
async function signIn(email: string) {
  const b = new Browser();
  await b.req('POST', '/api/auth/login', { email, password: PASSWORD });
  await b.req('POST', '/api/me/team', { team: 'demo/spain' });
  return b;
}

/** A browser's side of a subscription: its key pair and secret, and what it reads from a push. */
function receiver() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') },
    /** RFC 8291 the other way: the sender's key from the header, the same keys derived, the record opened. */
    read(body: Uint8Array): unknown {
      const b = Buffer.from(body);
      const salt = b.subarray(0, 16);
      const idlen = b[20]!;
      const sender = b.subarray(21, 21 + idlen);
      const shared = ecdh.computeSecret(sender);
      const info = Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), sender]);
      const ikm = Buffer.from(hkdfSync('sha256', shared, auth, info, 32));
      const key = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
      const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
      const record = b.subarray(21 + idlen);
      const decipher = createDecipheriv('aes-128-gcm', key, nonce);
      decipher.setAuthTag(record.subarray(record.length - 16));
      const plain = Buffer.concat([decipher.update(record.subarray(0, record.length - 16)), decipher.final()]);
      expect(plain.at(-1)).toBe(2);
      return JSON.parse(plain.subarray(0, -1).toString('utf8'));
    },
  };
}

const FCM = 'https://fcm.googleapis.com/fcm/send/abc123';

beforeAll(async () => {
  world = await buildWorld();
  app = createApp(world.services, { host: '127.0.0.1', locale: 'en-US' }).app as unknown as Hono;
  who['ana'] = (await authenticate(world.db, world.tokens.anaSpain))!;
  who['luis'] = (await authenticate(world.db, world.tokens.luisSpain))!;
});
afterAll(async () => {
  await world?.db.close();
});
beforeEach(() => {
  sent.calls.length = 0;
  sent.status = 201;
});

describe('the encryption of a push', () => {
  it('is RFC 8291’s: its example, byte for byte', () => {
    const body = encryptPush(
      Buffer.from('When I grow up, I want to be a watermelon'),
      'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      'BTBZMqHH6r4Tts7J_aSIgg',
      { salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'), senderPrivateKey: Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url') },
    );
    expect(body.toString('base64url')).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('opens only for the browser it was made for, with a new key each time', () => {
    const r = receiver();
    const a = encryptPush(Buffer.from('{"title":"hi"}'), r.keys.p256dh, r.keys.auth);
    const b = encryptPush(Buffer.from('{"title":"hi"}'), r.keys.p256dh, r.keys.auth);
    expect(r.read(a)).toEqual({ title: 'hi' });
    expect(a.subarray(21, 86).equals(b.subarray(21, 86))).toBe(false);
    expect(() => receiver().read(a)).toThrow();
    expect(() => encryptPush(Buffer.from('x'), 'not-a-key', r.keys.auth)).toThrow();
  });
});

describe('a subscription’s address', () => {
  it('is one of the browsers’ push services, over https, and nothing else', () => {
    expect(pushEndpoint(FCM)).toBe(FCM);
    expect(pushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x')).toBeTruthy();
    expect(pushEndpoint('https://web.push.apple.com/QGx')).toBeTruthy();
    expect(pushEndpoint('https://wns2-db5p.notify.windows.com/w/?token=x')).toBeTruthy();
    for (const no of ['http://fcm.googleapis.com/fcm/send/x', 'https://example.com/push', 'https://fcm.googleapis.com:8443/x', 'https://u:p@fcm.googleapis.com/x', 'https://localhost/x', 'https://fcm.googleapis.com.evil.example/x', 42, 'nonsense']) {
      expect(pushEndpoint(no)).toBeNull();
    }
  });
});

describe('the installation’s keys', () => {
  it('are made once and kept sealed, and sign a token for each push service', async () => {
    const keys = await vapidKeys(world.db, world.services.pool.box);
    expect(Buffer.from(keys.publicKey, 'base64url')).toHaveLength(65);
    expect((await vapidKeys(world.db, world.services.pool.box)).publicKey).toBe(keys.publicKey);
    const [row] = await world.db.query<{ private_key: string }>('SELECT private_key FROM web_push_keys');
    expect(row!.private_key).not.toContain(String(keys.privateKey.d));
    const header = await vapidAuthorization(FCM, keys, 'https://dash.example.org');
    const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
    expect(k).toBe(keys.publicKey);
    expect(decodeProtectedHeader(token!)).toEqual({ typ: 'JWT', alg: 'ES256' });
    const { d: _private, ...publicJwk } = keys.privateKey;
    const { payload } = await jwtVerify(token!, await importJWK(publicJwk, 'ES256'));
    expect(payload).toMatchObject({ aud: 'https://fcm.googleapis.com', sub: 'https://dash.example.org' });
    expect(payload.exp! - Date.now() / 1000).toBeLessThanOrEqual(12 * 3600 + 5);
  });
});

describe('turning pushes on in a browser', () => {
  it('gives the key, keeps the browser’s subscription for its person, and forgets it when asked', async () => {
    const luis = await signIn('luis@demo.com');
    const key = await luis.req('GET', '/api/push');
    expect(key.json).toEqual({ key: (await vapidKeys(world.db, world.services.pool.box)).publicKey, devices: 0 });
    const r = receiver();
    expect(await luis.req('POST', '/api/push/subscriptions', { endpoint: 'https://example.com/x', keys: r.keys })).toMatchObject({ status: 400, json: { code: 'push.endpoint' } });
    expect(await luis.req('POST', '/api/push/subscriptions', { endpoint: FCM, keys: { p256dh: 'x', auth: r.keys.auth } })).toMatchObject({ status: 400, json: { code: 'push.keys' } });
    expect((await luis.req('POST', '/api/push/subscriptions', { endpoint: FCM, keys: r.keys })).json).toEqual({ devices: 1 });
    // The same browser, signed in as someone else: theirs now.
    const ana = await signIn('ana@demo.com');
    expect((await ana.req('POST', '/api/push/subscriptions', { endpoint: FCM, keys: r.keys })).json).toEqual({ devices: 1 });
    expect((await luis.req('GET', '/api/push')).json.devices).toBe(0);
    // Only the person whose browser it is forgets it.
    expect((await luis.req('POST', '/api/push/subscriptions/remove', { endpoint: FCM })).json).toEqual({ devices: 0 });
    expect((await ana.req('POST', '/api/push/subscriptions/remove', { endpoint: FCM })).json).toEqual({ devices: 0 });
    expect(await world.db.query('SELECT 1 FROM push_subscriptions')).toHaveLength(0);
  });

  it('lets a person turn a kind’s pushes off, only for the kinds that come as pushes', async () => {
    const luis = await signIn('luis@demo.com');
    const prefs = (await luis.req('GET', '/api/notifications/prefs')).json.kinds as { kind: string; push?: boolean }[];
    expect(prefs.filter((p) => p.push !== undefined).map((p) => p.kind)).toEqual(['comment.mention', 'comment.reply', 'alert.fired']);
    expect(await luis.req('PUT', '/api/notifications/prefs', { kind: 'dataset.late', push: false })).toMatchObject({ status: 400 });
    const after = (await luis.req('PUT', '/api/notifications/prefs', { kind: 'alert.fired', push: false })).json.kinds as { kind: string; push?: boolean; in_app: boolean }[];
    expect(after.find((p) => p.kind === 'alert.fired')).toEqual({ kind: 'alert.fired', in_app: true, push: false });
    await luis.req('PUT', '/api/notifications/prefs', { kind: 'alert.fired', push: true });
  });
});

describe('a notification that comes as a push', () => {
  const pushJobs = () => world.db.query<{ subject_id: string }>(`SELECT subject_id FROM jobs WHERE kind = $1 AND state = 'queued'`, [PUSH_JOB]);

  it('is queued for those with a browser that takes pushes, of a kind that comes as one and not turned off', async () => {
    const { userId: ana, teamId } = who['ana']!;
    const luis = who['luis']!.userId;
    const r = receiver();
    await world.db.query("INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth) VALUES (gen_random_uuid(), $1, $2, $3, $4)", [luis, FCM, r.keys.p256dh, r.keys.auth]);
    await notify(world.db, { userIds: [luis, ana], teamId, kind: 'comment.mention', by: ana, subject: { href: '/d/sales?comments=t1', who: 'Ana', title: 'Sales', block: 'Revenue' } });
    await notify(world.db, { userIds: [luis], teamId, kind: 'dataset.late', subject: { href: '/data', dataset: 'x', newest: '' } });
    expect(await pushJobs()).toHaveLength(1);
    await setNotificationPref(world.db, luis, 'comment.reply', { push: false });
    await notify(world.db, { userIds: [luis], teamId, kind: 'comment.reply', subject: { href: '/d/sales', who: 'Ana', title: 'Sales', block: '' } });
    expect(await pushJobs()).toHaveLength(1);

    // Sent: encrypted for the browser, signed, in the person's language, leading to the thread in its team.
    await world.db.query("UPDATE users SET language = 'es' WHERE id = $1", [luis]);
    expect(await runNextJob(world.db, world.services, pushJob('en-US'))).toBe(true);
    expect(sent.calls).toHaveLength(1);
    const { url, init } = sent.calls[0]!;
    expect(url).toBe(FCM);
    const headers = init.headers as Record<string, string>;
    expect(headers).toMatchObject({ 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400' });
    expect(headers['authorization']).toMatch(/^vapid t=.+, k=.+$/);
    expect(r.read(init.body as Uint8Array)).toEqual({
      title: 'Ana te mencionó en «Sales»',
      body: 'En el bloque «Revenue»:',
      href: '/d/sales?comments=t1',
      tag: expect.stringMatching(/^comment-/),
      team: 'demo/spain',
    });
    const [device] = await world.db.query<{ last_sent_at: Date | null }>('SELECT last_sent_at FROM push_subscriptions WHERE user_id = $1', [luis]);
    expect(device!.last_sent_at).not.toBeNull();
  });

  it('is not sent once read in the app, and its browser is forgotten when its push service no longer knows it', async () => {
    const { teamId } = who['ana']!;
    const luis = who['luis']!.userId;
    await notify(world.db, { userIds: [luis], teamId, kind: 'comment.mention', subject: { href: '/d/sales', who: 'Ana', title: 'Sales', block: '' } });
    await world.db.query('UPDATE notifications SET read_at = now() WHERE user_id = $1', [luis]);
    await runNextJob(world.db, world.services, pushJob('en-US'));
    expect(sent.calls).toHaveLength(0);

    await notify(world.db, { userIds: [luis], teamId, kind: 'alert.fired', subject: { href: '/d/sales', title: 'Sales', sentence: 'Revenue fell by more than 10%' } });
    sent.status = 410;
    await runNextJob(world.db, world.services, pushJob('en-US'));
    expect(sent.calls).toHaveLength(1);
    expect(await world.db.query('SELECT 1 FROM push_subscriptions WHERE user_id = $1', [luis])).toHaveLength(0);
  });

  it('says an alert in its own sentence, and refuses a path that leaves the app', () => {
    expect(pushMessage('alert.fired', { href: '/d/sales', title: 'Sales', sentence: 'Revenue fell' }, 'en', 'n1', 'demo/spain')).toEqual({
      title: '⚠ Revenue fell',
      body: 'Sales',
      href: '/d/sales',
      tag: 'alert-/d/sales',
      team: 'demo/spain',
    });
    expect(pushMessage('comment.reply', { href: '//evil.example/x', who: 'A', title: 'T', block: '' }, 'en', 'n2', 'demo/spain')!.href).toBe('/');
    expect(pushMessage('dataset.late', { href: '/data' }, 'en', 'n3', 'demo/spain')).toBeNull();
  });
});

describe('the service worker', () => {
  it('is served at /sw.js, and the app’s pages may run it and no other worker', async () => {
    const page = await new Browser().req('GET', '/');
    const csp = page.headers.get('content-security-policy') ?? '';
    expect(csp).toMatch(/worker-src http:\/\/localhost(:\d+)?\/sw\.js[;\s]/);
  });
});
