import { randomBytes, randomUUID } from 'node:crypto';
import type { Db } from './db.js';
import { UserError } from './errors.js';
import { ALGORITHMS, assertedId, toBase64url, verifyAssertion, verifyRegistration, WebAuthnError, type NewPasskey, type Site } from './webauthn.js';
import { MAX_PASSKEYS, PASSKEY_NAME_LENGTH } from './shared/limits.js';

/**
 * A person's passkeys: the options a browser needs to create or use one, the
 * challenges it signs (each good once, for a few minutes), and the passkeys
 * kept. What two-step sign-in does with them is in two-factor.ts; the checks
 * of what the browser sends are in webauthn.ts.
 */

/** How long a browser has to create or use a passkey after asking. */
export const PASSKEY_MINUTES = 5;
const TIMEOUT_MS = PASSKEY_MINUTES * 60_000;

export type { Site } from './webauthn.js';

/** A site as the browser sees it: the page's origin and the name passkeys are made for, with the platform's name to show. */
export interface PasskeySite extends Site {
  name: string;
}

/**
 * The site a request comes from: the page's origin when it is the public
 * address or the request's own (the only origins the API accepts changes
 * from), otherwise the public address.
 */
export function siteOf(publicUrl: string, requestUrl: string, origin: string | undefined, name: string): PasskeySite {
  const allowed = [new URL(publicUrl).origin, new URL(requestUrl).origin];
  const page = origin && allowed.includes(origin) ? origin : allowed[0]!;
  return { origin: page, rpId: new URL(page).hostname, name };
}

export interface PasskeyView {
  id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

export async function listPasskeys(db: Db, userId: string): Promise<PasskeyView[]> {
  const rows = await db.query<{ id: string; name: string; created_at: Date | string; last_used_at: Date | string | null }>(
    'SELECT id, name, created_at, last_used_at FROM user_passkeys WHERE user_id = $1 ORDER BY created_at, id',
    [userId],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, created_at: iso(r.created_at)!, last_used_at: iso(r.last_used_at) }));
}

export const newChallenge = () => randomBytes(32).toString('base64url');

/** The person's id as the user handle: opaque (a UUID), never their email. */
const userHandle = (userId: string) => toBase64url(Buffer.from(userId.replace(/-/g, ''), 'hex'));

async function credentials(db: Db, userId: string) {
  const rows = await db.query<{ credential_id: Buffer | Uint8Array; transports: string[] }>('SELECT credential_id, transports FROM user_passkeys WHERE user_id = $1', [userId]);
  return rows.map((r) => ({ type: 'public-key' as const, id: toBase64url(r.credential_id), ...(r.transports.length ? { transports: r.transports } : {}) }));
}

/**
 * What navigator.credentials.create needs, as JSON (binary parts in
 * base64url): the site, the person, the challenge, the algorithms accepted and
 * the passkeys they already have, so one authenticator is not added twice.
 * A passkey the authenticator keeps (resident) when it can: signing in without
 * a password can later use the same ones.
 */
export async function creationOptions(db: Db, site: PasskeySite, user: { id: string; email: string; name: string }, challenge: string) {
  return {
    challenge,
    rp: { id: site.rpId, name: site.name },
    user: { id: userHandle(user.id), name: user.email, displayName: user.name || user.email },
    pubKeyCredParams: [ALGORITHMS.ES256, ALGORITHMS.EdDSA, ALGORITHMS.RS256].map((alg) => ({ type: 'public-key' as const, alg })),
    excludeCredentials: await credentials(db, user.id),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
    attestation: 'none',
    timeout: TIMEOUT_MS,
  };
}

/**
 * What navigator.credentials.get needs: the challenge and the person's passkeys.
 * As a second step after the password, the authenticator need not ask for its
 * PIN or a fingerprint: touching it shows the person has it.
 */
export async function requestOptions(db: Db, site: PasskeySite, userId: string, challenge: string) {
  return { challenge, rpId: site.rpId, allowCredentials: await credentials(db, userId), userVerification: 'discouraged', timeout: TIMEOUT_MS };
}

// ---- challenges of a signed-in person ------------------------------------------

export type ChallengePurpose = 'register' | 'confirm';

/** A new challenge for the person, replacing one of the same purpose. */
export async function saveChallenge(db: Db, userId: string, purpose: ChallengePurpose): Promise<string> {
  const challenge = newChallenge();
  await db.query(
    `INSERT INTO passkey_challenges (user_id, purpose, challenge) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, purpose) DO UPDATE SET challenge = EXCLUDED.challenge, created_at = now()`,
    [userId, purpose, challenge],
  );
  return challenge;
}

/** The person's challenge of this purpose, used up: null when there is none, or it is too old. */
export async function takeChallenge(db: Db, userId: string, purpose: ChallengePurpose): Promise<string | null> {
  const [r] = await db.query<{ challenge: string; fresh: boolean }>(
    `DELETE FROM passkey_challenges WHERE user_id = $1 AND purpose = $2
     RETURNING challenge, created_at > now() - $3::double precision * interval '1 minute' AS fresh`,
    [userId, purpose, PASSKEY_MINUTES],
  );
  return r?.fresh ? r.challenge : null;
}

// ---- keeping and using passkeys -------------------------------------------------

export const notCreated = () => new UserError('That passkey could not be added. Try again, or with another one.', 'invalid', 'passkey.not_created');

/** A new passkey checked against its challenge: refused as one sentence, whatever the browser sent. */
export function checkNew(credential: unknown, challenge: string | null, site: Site): NewPasskey {
  if (!challenge) throw new UserError('Adding the passkey took too long. Start again.', 'invalid', 'passkey.expired');
  try {
    return verifyRegistration(credential, challenge, site);
  } catch (err) {
    if (err instanceof WebAuthnError) throw notCreated();
    throw err;
  }
}

/** Keeps a checked passkey for the person, under the name they gave (or a numbered one). */
export async function storePasskey(db: Db, userId: string, p: NewPasskey, name: unknown): Promise<PasskeyView> {
  const [count] = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM user_passkeys WHERE user_id = $1', [userId]);
  const n = count?.n ?? 0;
  if (n >= MAX_PASSKEYS) throw new UserError(`You have ${MAX_PASSKEYS} passkeys, the most there may be. Remove one first.`, 'invalid', 'passkey.too_many', { p1: MAX_PASSKEYS });
  const given = typeof name === 'string' ? name.trim().slice(0, PASSKEY_NAME_LENGTH) : '';
  const id = randomUUID();
  const rows = await db.query<{ id: string }>(
    `INSERT INTO user_passkeys (id, user_id, credential_id, public_key, algorithm, counter, transports, name)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (credential_id) DO NOTHING RETURNING id`,
    [id, userId, p.credentialId, p.publicKey, p.algorithm, p.counter, p.transports, given || `Passkey ${n + 1}`],
  );
  if (!rows.length) throw new UserError('That passkey is already added.', 'invalid', 'passkey.exists');
  return (await listPasskeys(db, userId)).find((k) => k.id === id)!;
}

/**
 * Whether what the browser sent is one of the person's passkeys, used for this
 * challenge. A passkey that works moves its counter and its last use.
 */
export async function usePasskey(db: Db, userId: string, credential: unknown, challenge: string | null, site: Site): Promise<boolean> {
  const id = assertedId(credential);
  if (!challenge || !id) return false;
  const [kept] = await db.query<{ id: string; public_key: Buffer | Uint8Array; algorithm: number; counter: string | number }>(
    'SELECT id, public_key, algorithm, counter FROM user_passkeys WHERE user_id = $1 AND credential_id = $2',
    [userId, id],
  );
  if (!kept) return false;
  let counter: number;
  try {
    ({ counter } = verifyAssertion(credential, challenge, site, { publicKey: Buffer.from(kept.public_key), algorithm: kept.algorithm, counter: Number(kept.counter) }));
  } catch (err) {
    if (err instanceof WebAuthnError) return false;
    throw err;
  }
  // Only forward: two uses at once with the same counter cannot both pass.
  const moved = await db.query('UPDATE user_passkeys SET counter = $2, last_used_at = now() WHERE id = $1 AND (counter < $2 OR $2 = 0) RETURNING id', [kept.id, counter]);
  return moved.length > 0;
}

export async function removePasskey(db: Db, userId: string, id: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
  return (await db.query('DELETE FROM user_passkeys WHERE user_id = $1 AND id = $2 RETURNING id', [userId, id])).length > 0;
}

export async function passkeyCount(db: Db, userId: string): Promise<number> {
  const [r] = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM user_passkeys WHERE user_id = $1', [userId]);
  return r?.n ?? 0;
}
