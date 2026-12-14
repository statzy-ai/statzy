import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import qrcode from 'qrcode-generator';
import { hashToken, type SecretBox } from './crypto.js';
import type { Db } from './db.js';
import { UserError } from './errors.js';
import { Limiter } from './limiter.js';
import {
  checkNew,
  creationOptions,
  listPasskeys,
  newChallenge,
  passkeyCount,
  removePasskey,
  requestOptions,
  saveChallenge,
  storePasskey,
  takeChallenge,
  usePasskey,
  type PasskeySite,
  type PasskeyView,
} from './passkeys.js';
import { SIGN_IN_TICKET_MINUTES } from './shared/limits.js';

/**
 * Two-step sign-in: after the password, a code from an authenticator app
 * (TOTP, RFC 6238: HMAC-SHA1, 30-second steps, six digits), one of the
 * person's passkeys (passkeys.ts), or one of ten recovery codes, each good
 * once. It is on while the person has the app or a passkey; the recovery codes
 * come with the first of them and go with the last. A person sets the app up
 * by scanning a QR code and typing the code it shows, and adds a passkey from
 * their browser; an organization may require either of its members, who then
 * set one up the next time they sign in with a password.
 * Signing in with the organization's provider (single sign-on) asks for no
 * code here: the provider asks for its own.
 *
 * The secret is sealed with the server's key; recovery codes are kept as
 * hashes. A code works once: the last time step used is kept, so a code seen
 * over someone's shoulder cannot be typed again in the same minute.
 */

const STEP_SECONDS = 30;
const DIGITS = 6;
/** Steps before and after now that are accepted, for a phone's clock a little off. */
const DRIFT = 1;
export const RECOVERY_CODES = 10;
/** How long a sign-in halfway (the password was right) waits for its code. */
export const TICKET_MINUTES = SIGN_IN_TICKET_MINUTES;
/** Codes tried on one sign-in halfway before it is refused. */
export const MAX_ATTEMPTS = 5;
/**
 * The name authenticator apps show beside the code. Only new enrolments get it:
 * the code of an account set up before does not depend on it, and keeps working.
 */
export const ISSUER = 'Statzy';

// ---- base32 (RFC 4648), as authenticator apps read secrets -------------------

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function fromBase32(text: string): Buffer {
  const clean = text.replace(/[\s=-]/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error('Not base32');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

// ---- codes ------------------------------------------------------------------

/** The code of a time step. */
export function codeAt(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  const n = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS;
  return String(n).padStart(DIGITS, '0');
}

export const stepOf = (ms: number) => Math.floor(ms / 1000 / STEP_SECONDS);

/** The step a typed code belongs to, near now and after the last one used; null when it is none of them. */
export function matchCode(secret: Buffer, typed: string, now = Date.now(), lastStep: number | null = null): number | null {
  const code = typed.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) return null;
  const current = stepOf(now);
  for (let step = current - DRIFT; step <= current + DRIFT; step++) {
    if (lastStep !== null && step <= lastStep) continue;
    if (timingSafeEqual(Buffer.from(codeAt(secret, step)), Buffer.from(code))) return step;
  }
  return null;
}

/** What an authenticator app scans: the account and the secret. */
export function otpauthUri(secret: string, account: string, issuer = ISSUER): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
}

/** A QR code as an SVG image: dark squares on white, with the quiet zone around them. */
export function qrSvg(text: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const margin = 4;
  let path = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) path += `M${c + margin} ${r + margin}h1v1h-1z`;
  const size = n + margin * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

/** Ten recovery codes like "k7qm-2x9f": 40 random bits each, easy to read and to type. */
export function newRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODES }, () => {
    const s = base32(randomBytes(5)).toLowerCase();
    return `${s.slice(0, 4)}-${s.slice(4, 8)}`;
  });
}

const normalCode = (code: string) => code.trim().toLowerCase().replace(/\s+/g, '');

/**
 * What is kept of a recovery code: its HMAC with a key derived from the
 * server's, so a copy of the database alone does not give the codes back (40
 * bits each: a plain hash of one is found in minutes). Codes kept before as
 * their SHA-256 (legacyRecoveryKey) still work until used or replaced.
 */
const recoveryKey = (box: SecretBox, code: string) => `k1:${box.mac('recovery-code', normalCode(code))}`;
/** What a code may be kept as: with the current key, a key being replaced, or before keys (SHA-256). */
const recoveryKeys = (box: SecretBox, code: string) => [...box.macs('recovery-code', normalCode(code)).map((m) => `k1:${m}`), legacyRecoveryKey(code)];
const legacyRecoveryKey = (code: string) => hashToken(normalCode(code));

async function saveRecoveryCodes(db: Db, box: SecretBox, userId: string): Promise<string[]> {
  const codes = newRecoveryCodes();
  await db.query('DELETE FROM user_recovery_codes WHERE user_id = $1', [userId]);
  for (const code of codes) await db.query('INSERT INTO user_recovery_codes (user_id, code_hash) VALUES ($1, $2)', [userId, recoveryKey(box, code)]);
  return codes;
}

// ---- a person's two-step sign-in ---------------------------------------------

interface Row {
  totp_secret: string | null;
  totp_enabled_at: Date | string | null;
  totp_last_step: string | number | null;
  passkeys: number;
}

async function rowOf(db: Db, userId: string): Promise<Row> {
  const [r] = await db.query<Row>(
    `SELECT u.totp_secret, u.totp_enabled_at, u.totp_last_step, (SELECT count(*)::int FROM user_passkeys p WHERE p.user_id = u.id) AS passkeys
       FROM users u WHERE u.id = $1`,
    [userId],
  );
  if (!r) throw new UserError('This account no longer exists.', 'not_found', 'person.gone');
  return r;
}

/** Two-step sign-in is on while the person has the app or a passkey. */
const isOn = (r: Row) => r.totp_enabled_at !== null || r.passkeys > 0;

/** Whether an organization the person belongs to (by a team, or as its admin) requires two-step sign-in. */
export async function twoFactorRequired(db: Db, userId: string): Promise<boolean> {
  const [r] = await db.query<{ required: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM organizations o
        WHERE o.require_two_factor
          AND (o.id IN (SELECT t.organization_id FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.user_id = $1)
               OR o.id IN (SELECT a.organization_id FROM organization_admins a WHERE a.user_id = $1))
     ) AS required`,
    [userId],
  );
  return r?.required ?? false;
}

export interface TwoFactorStatus {
  /** On: the person has the app or a passkey. */
  enabled: boolean;
  /** Since when the authenticator app is set up; null when it is not. */
  app_since: string | null;
  passkeys: PasskeyView[];
  required: boolean;
  recovery_left: number;
}

export async function twoFactorStatus(db: Db, userId: string): Promise<TwoFactorStatus> {
  const r = await rowOf(db, userId);
  const [left] = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM user_recovery_codes WHERE user_id = $1 AND used_at IS NULL', [userId]);
  return {
    enabled: isOn(r),
    app_since: r.totp_enabled_at ? new Date(r.totp_enabled_at).toISOString() : null,
    passkeys: await listPasskeys(db, userId),
    required: await twoFactorRequired(db, userId),
    recovery_left: isOn(r) ? left!.n : 0,
  };
}

// ---- showing it is the person, where it is on -------------------------------------

/** What shows it is the person: a code (from the app, or a recovery code), or one of their passkeys used for a 'confirm' challenge. */
export interface Proof {
  code?: string | undefined;
  passkey?: unknown;
}

/** A proof, and the site a passkey in it was used on. */
export interface Confirm {
  site: PasskeySite;
  proof: Proof;
}

const passkeyFailed = () => new UserError('That passkey did not work. Try again, or type a code.', 'invalid', 'two_factor.passkey_failed');

/**
 * Refused unless the proof is right. A code counts against the person's
 * brakes (checkCode); a passkey cannot be guessed, so it does not.
 */
async function requireProof(db: Db, box: SecretBox, userId: string, confirm: Confirm): Promise<void> {
  const { proof, site } = confirm;
  if (proof.passkey !== undefined && proof.passkey !== null) {
    if (!(await usePasskey(db, userId, proof.passkey, await takeChallenge(db, userId, 'confirm'), site))) throw passkeyFailed();
    return;
  }
  if (!(await checkCode(db, box, userId, proof.code ?? ''))) throw new UserError('That code does not match.', 'invalid', 'two_factor.wrong_code');
}

/** A new secret to scan, with its QR code: what setting it up shows. */
function newSecret(account: string) {
  const secret = base32(randomBytes(20));
  const uri = otpauthUri(secret, account);
  return { secret, uri, qr_svg: qrSvg(uri) };
}

/**
 * Starts setting the app up, for someone signed in: a secret kept until a code
 * from it confirms it. With a passkey already, only after showing it is them.
 */
export async function startSetup(db: Db, box: SecretBox, userId: string, account: string, confirm: Confirm) {
  const r = await rowOf(db, userId);
  if (r.totp_enabled_at) throw new UserError('Two-step sign-in is already on.', 'invalid', 'two_factor.on');
  if (isOn(r)) await requireProof(db, box, userId, confirm);
  const setup = newSecret(account);
  await db.query('UPDATE users SET totp_secret = $2 WHERE id = $1', [userId, box.seal(setup.secret)]);
  return setup;
}

/** Turns the app on with a code from the secret being set up; the recovery codes, when they are new, are shown this once. */
export async function confirmSetup(db: Db, box: SecretBox, userId: string, code: string): Promise<{ recovery_codes: string[] }> {
  const r = await rowOf(db, userId);
  if (r.totp_enabled_at) throw new UserError('Two-step sign-in is already on.', 'invalid', 'two_factor.on');
  if (!r.totp_secret) throw new UserError('Start setting it up first.', 'invalid', 'two_factor.not_started');
  return enable(db, box, userId, fromBase32(box.open(r.totp_secret)), r.totp_secret, code);
}

async function enable(db: Db, box: SecretBox, userId: string, secret: Buffer, sealed: string, code: string) {
  const step = matchCode(secret, code);
  if (step === null) throw new UserError('That code does not match. Type the one the app shows now.', 'invalid', 'two_factor.wrong_code');
  // Only while it is off: a sign-in ticket made before the person set it up elsewhere must not replace what they set up.
  const turned = await db.query('UPDATE users SET totp_secret = $2, totp_enabled_at = now(), totp_last_step = $3 WHERE id = $1 AND totp_enabled_at IS NULL RETURNING id', [userId, sealed, step]);
  if (!turned.length) throw new UserError('Two-step sign-in is already on.', 'invalid', 'two_factor.on');
  // With a passkey the person has recovery codes already: they stay.
  return { recovery_codes: (await passkeyCount(db, userId)) ? [] : await saveRecoveryCodes(db, box, userId) };
}

/**
 * Brakes on guessing a person's codes, wherever the guesses come from: the
 * second step of any number of sign-ins, or a session turning it off. A
 * ticket's own attempts do not bound them, since every right password gives a
 * new ticket. Three codes in a million are good at any moment, so these allow
 * under one chance in ten thousand a day. Each attempt counts when it
 * starts, before the code is checked; a right code lifts both, since only the
 * person's app or recovery codes give one. Nothing else lifts them: not a
 * right password, nor a new one.
 */
export const CODE_BRAKES = {
  window: new Limiter('two-factor', 10, 15 * 60_000),
  day: new Limiter('two-factor-day', 30, 24 * 3_600_000),
} as const;

const tooMany = () =>
  new UserError('Too many wrong codes. Wait a while and try again; if you lost your phone and your recovery codes, ask an admin of your organization.', 'forbidden', 'two_factor.too_many');

/**
 * Checks a code of someone with two-step sign-in on: one from the app (each
 * step once) or an unused recovery code (then used up). False when it is
 * neither; refused when the person's brakes are used up.
 */
export async function checkCode(db: Db, box: SecretBox, userId: string, typed: string): Promise<boolean> {
  const r = await rowOf(db, userId);
  if (!isOn(r) || !typed.trim() || typed.length > 40) return false;
  if (!(await CODE_BRAKES.window.take(db, userId)) || !(await CODE_BRAKES.day.take(db, userId))) throw tooMany();
  const right = await matches(db, box, userId, r, typed);
  if (right) {
    await CODE_BRAKES.window.clear(db, userId);
    await CODE_BRAKES.day.clear(db, userId);
  }
  return right;
}

async function matches(db: Db, box: SecretBox, userId: string, r: Row, typed: string): Promise<boolean> {
  const last = r.totp_last_step === null ? null : Number(r.totp_last_step);
  // Without the app, only a recovery code.
  const step = r.totp_enabled_at && r.totp_secret ? matchCode(fromBase32(box.open(r.totp_secret)), typed, Date.now(), last) : null;
  if (step !== null) {
    // Only forward: two sign-ins with codes at once cannot both use the same step.
    const moved = await db.query('UPDATE users SET totp_last_step = $2 WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2) RETURNING id', [userId, step]);
    return moved.length > 0;
  }
  const used = await db.query('UPDATE user_recovery_codes SET used_at = now() WHERE user_id = $1 AND code_hash = ANY($2::text[]) AND used_at IS NULL RETURNING user_id', [
    userId,
    recoveryKeys(box, typed),
  ]);
  return used.length > 0;
}

/** New recovery codes, the old ones no longer good, after a code or a passkey shows it is the person. */
export async function newRecovery(db: Db, box: SecretBox, userId: string, confirm: Confirm): Promise<{ recovery_codes: string[] }> {
  if (!isOn(await rowOf(db, userId))) throw new UserError('Two-step sign-in is off.', 'invalid', 'two_factor.off');
  await requireProof(db, box, userId, confirm);
  return { recovery_codes: await saveRecoveryCodes(db, box, userId) };
}

const stillRequired = () => new UserError('Your organization requires two-step sign-in, so it stays on.', 'forbidden', 'two_factor.required');

/** With neither the app nor a passkey left, the recovery codes go too: two-step sign-in is off. */
async function offWhenNoneLeft(db: Db, userId: string) {
  if (!isOn(await rowOf(db, userId))) await db.query('DELETE FROM user_recovery_codes WHERE user_id = $1', [userId]);
}

/**
 * Removes the authenticator app, after a code or a passkey shows it is the
 * person; not when it is all they have and an organization of theirs requires it.
 */
export async function turnOff(db: Db, box: SecretBox, userId: string, confirm: Confirm) {
  const r = await rowOf(db, userId);
  if (!r.totp_enabled_at) throw new UserError('The authenticator app is not set up.', 'invalid', 'two_factor.off');
  if (!r.passkeys && (await twoFactorRequired(db, userId))) throw stillRequired();
  await requireProof(db, box, userId, confirm);
  await db.query('UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = $1', [userId]);
  await offWhenNoneLeft(db, userId);
}

/** Takes it off a person (who lost their phone, their passkeys and their recovery codes): an admin's doing, or the person's own. */
export async function clearTwoFactor(db: Db, userId: string) {
  await db.query('UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = $1', [userId]);
  await db.query('DELETE FROM user_passkeys WHERE user_id = $1', [userId]);
  await db.query('DELETE FROM passkey_challenges WHERE user_id = $1', [userId]);
  await db.query('DELETE FROM user_recovery_codes WHERE user_id = $1', [userId]);
}

// ---- a signed-in person's passkeys --------------------------------------------------

/**
 * What the browser needs to create a passkey. Where two-step sign-in is on
 * already, only after a code or a passkey shows it is the person: a session
 * left open somewhere must not add a way in of its own.
 */
export async function passkeyOptions(db: Db, box: SecretBox, user: { id: string; email: string; name: string }, confirm: Confirm) {
  if (isOn(await rowOf(db, user.id))) await requireProof(db, box, user.id, confirm);
  return creationOptions(db, confirm.site, user, await saveChallenge(db, user.id, 'register'));
}

/** Keeps the passkey the browser created. The first way of two-step sign-in brings the recovery codes, shown this once. */
export async function addPasskey(db: Db, box: SecretBox, site: PasskeySite, userId: string, credential: unknown, name: unknown) {
  const p = checkNew(credential, await takeChallenge(db, userId, 'register'), site);
  const first = !isOn(await rowOf(db, userId));
  const passkey = await storePasskey(db, userId, p, name);
  return { passkey, recovery_codes: first ? await saveRecoveryCodes(db, box, userId) : [] };
}

/** What the browser needs to show it is the person with one of their passkeys, before something that asks for it. */
export async function confirmOptions(db: Db, site: PasskeySite, userId: string) {
  if (!(await passkeyCount(db, userId))) throw new UserError('You have no passkey: type a code instead.', 'invalid', 'passkey.none');
  return requestOptions(db, site, userId, await saveChallenge(db, userId, 'confirm'));
}

/** Removes one of the person's passkeys, after a code or a passkey shows it is them; not their last way where it is required. */
export async function removePasskeyOf(db: Db, box: SecretBox, userId: string, id: string, confirm: Confirm) {
  const r = await rowOf(db, userId);
  if (!r.totp_enabled_at && r.passkeys <= 1 && (await twoFactorRequired(db, userId))) throw stillRequired();
  await requireProof(db, box, userId, confirm);
  if (!(await removePasskey(db, userId, id))) throw new UserError('There is no such passkey.', 'not_found', 'passkey.not_found');
  await offWhenNoneLeft(db, userId);
}

// ---- a sign-in halfway ----------------------------------------------------------

/**
 * What a right password leads to for this person: nothing more, a code or a
 * passkey, or setting one up first (their organization requires it and they
 * have none).
 */
export async function secondStep(db: Db, userId: string): Promise<'none' | 'code' | 'enroll'> {
  const r = await rowOf(db, userId);
  if (isOn(r)) return 'code';
  return (await twoFactorRequired(db, userId)) ? 'enroll' : 'none';
}

/** The ways a person can take the second step besides a recovery code: the app's code, a passkey. */
export type SecondStepMethod = 'app' | 'passkey';

export async function secondStepMethods(db: Db, userId: string): Promise<SecondStepMethod[]> {
  const r = await rowOf(db, userId);
  return [...(r.totp_enabled_at ? (['app'] as const) : []), ...(r.passkeys ? (['passkey'] as const) : [])];
}

/** A sign-in whose password was right, halfway: what comes next, its ticket and how it can be taken. Null when nothing more is needed. */
export async function startSecondStep(db: Db, userId: string): Promise<{ two_factor: 'code' | 'enroll'; ticket: string; methods: SecondStepMethod[] } | null> {
  const step = await secondStep(db, userId);
  if (step === 'none') return null;
  return { two_factor: step, ticket: await issueTicket(db, userId, step), methods: await secondStepMethods(db, userId) };
}

/** A ticket for the rest of a sign-in whose password was right: given to the browser, kept here by its hash. */
export async function issueTicket(db: Db, userId: string, purpose: 'code' | 'enroll'): Promise<string> {
  const ticket = randomBytes(24).toString('base64url');
  await db.query("DELETE FROM sign_in_tickets WHERE created_at < now() - interval '1 hour'");
  await db.query('INSERT INTO sign_in_tickets (ticket_hash, user_id, purpose) VALUES ($1, $2, $3)', [hashToken(ticket), userId, purpose]);
  return ticket;
}

interface Ticket {
  ticket_hash: string;
  user_id: string;
  email: string;
  name: string;
  purpose: 'code' | 'enroll';
  pending_secret: string | null;
  passkey_challenge: string | null;
  attempts: number;
}

const expired = () => new UserError('This sign-in took too long or had too many wrong codes. Sign in again.', 'invalid', 'two_factor.ticket');

/**
 * A ticket still good, counting this attempt; refused past its minutes or its
 * attempts. Asking for a passkey's options is no attempt: only using it is.
 */
async function takeTicket(db: Db, ticket: string, purpose: 'code' | 'enroll', attempt = true): Promise<Ticket> {
  if (!/^[\w-]{20,64}$/.test(ticket)) throw expired();
  const [t] = await db.query<Ticket>(
    `UPDATE sign_in_tickets s SET attempts = s.attempts + $5
       FROM users u
      WHERE s.ticket_hash = $1 AND s.purpose = $2 AND u.id = s.user_id
        AND s.created_at > now() - $3::double precision * interval '1 minute' AND s.attempts < $4
     RETURNING s.ticket_hash, s.user_id, u.email, u.name, s.purpose, s.pending_secret, s.passkey_challenge, s.attempts`,
    [hashToken(ticket), purpose, TICKET_MINUTES, MAX_ATTEMPTS, attempt ? 1 : 0],
  );
  if (!t) throw expired();
  return t;
}

/** A new challenge kept with the ticket, replacing one asked before. */
async function ticketChallenge(db: Db, t: Ticket): Promise<string> {
  const challenge = newChallenge();
  await db.query('UPDATE sign_in_tickets SET passkey_challenge = $2 WHERE ticket_hash = $1', [t.ticket_hash, challenge]);
  return challenge;
}

/** The ticket's challenge, used up whatever the browser sent. */
async function useTicketChallenge(db: Db, t: Ticket): Promise<string | null> {
  if (t.passkey_challenge) await db.query('UPDATE sign_in_tickets SET passkey_challenge = NULL WHERE ticket_hash = $1', [t.ticket_hash]);
  return t.passkey_challenge;
}

const used = (db: Db, t: Ticket) => db.query('DELETE FROM sign_in_tickets WHERE ticket_hash = $1', [t.ticket_hash]);

/**
 * The second step of a sign-in: the code (or a recovery code). The person it
 * signs in, or a refusal. `failed` is told of a wrong code, and whether the
 * person's brakes now refuse codes.
 */
export async function finishWithCode(
  db: Db,
  box: SecretBox,
  ticket: string,
  code: string,
  failed?: (userId: string, braked: boolean) => Promise<void>,
): Promise<{ userId: string; email: string }> {
  const t = await takeTicket(db, ticket, 'code');
  let right: boolean;
  try {
    right = await checkCode(db, box, t.user_id, code);
  } catch (err) {
    if (err instanceof UserError && err.code === 'two_factor.too_many') await failed?.(t.user_id, true);
    throw err;
  }
  if (!right) {
    await failed?.(t.user_id, false);
    throw new UserError('That code does not match. Type the one your app shows now, or a recovery code.', 'invalid', 'two_factor.wrong_code');
  }
  await used(db, t);
  return { userId: t.user_id, email: t.email };
}

/** The second step with a passkey: what the browser needs to use one of the person's. */
export async function ticketPasskeyOptions(db: Db, site: PasskeySite, ticket: string) {
  const t = await takeTicket(db, ticket, 'code', false);
  if (!(await passkeyCount(db, t.user_id))) throw new UserError('You have no passkey: type a code instead.', 'invalid', 'passkey.none');
  return requestOptions(db, site, t.user_id, await ticketChallenge(db, t));
}

/** The second step with a passkey: the person it signs in, or a refusal (`failed` is told). */
export async function finishWithPasskey(
  db: Db,
  site: PasskeySite,
  ticket: string,
  credential: unknown,
  failed?: (userId: string, braked: boolean) => Promise<void>,
): Promise<{ userId: string; email: string }> {
  const t = await takeTicket(db, ticket, 'code');
  if (!(await usePasskey(db, t.user_id, credential, await useTicketChallenge(db, t), site))) {
    await failed?.(t.user_id, false);
    throw passkeyFailed();
  }
  await used(db, t);
  return { userId: t.user_id, email: t.email };
}

/** For someone who must set it up to sign in, with a passkey instead of the app: what the browser needs to create one. */
export async function enrollPasskeyOptions(db: Db, site: PasskeySite, ticket: string) {
  const t = await takeTicket(db, ticket, 'enroll', false);
  return creationOptions(db, site, { id: t.user_id, email: t.email, name: t.name }, await ticketChallenge(db, t));
}

/** Keeps the passkey created, which turns two-step sign-in on and finishes the sign-in; the recovery codes are shown this once. */
export async function finishEnrollmentWithPasskey(
  db: Db,
  box: SecretBox,
  site: PasskeySite,
  ticket: string,
  credential: unknown,
  name: unknown,
): Promise<{ userId: string; recovery_codes: string[] }> {
  const t = await takeTicket(db, ticket, 'enroll');
  const p = checkNew(credential, await useTicketChallenge(db, t), site);
  // Set up elsewhere meanwhile: this sign-in starts again, and asks for it.
  if (isOn(await rowOf(db, t.user_id))) throw new UserError('Two-step sign-in is already on.', 'invalid', 'two_factor.on');
  await storePasskey(db, t.user_id, p, name);
  const codes = await saveRecoveryCodes(db, box, t.user_id);
  await used(db, t);
  return { userId: t.user_id, recovery_codes: codes };
}

/** For someone who must set it up to sign in: a secret to scan, kept with the ticket until a code confirms it. */
export async function enrollTicket(db: Db, box: SecretBox, ticket: string) {
  const t = await takeTicket(db, ticket, 'enroll');
  const setup = newSecret(t.email);
  await db.query('UPDATE sign_in_tickets SET pending_secret = $2 WHERE ticket_hash = $1', [t.ticket_hash, box.seal(setup.secret)]);
  return setup;
}

/** Turns it on with the first code, which also finishes the sign-in; the recovery codes are shown this once. */
export async function finishEnrollment(db: Db, box: SecretBox, ticket: string, code: string): Promise<{ userId: string; recovery_codes: string[] }> {
  const t = await takeTicket(db, ticket, 'enroll');
  if (!t.pending_secret) throw new UserError('Scan the code first.', 'invalid', 'two_factor.not_started');
  const done = await enable(db, box, t.user_id, fromBase32(box.open(t.pending_secret)), t.pending_secret, code);
  await used(db, t);
  return { userId: t.user_id, ...done };
}
