import { createHash } from 'node:crypto';
import { importPKCS8, SignJWT } from 'jose';
import type { SecretBox } from './crypto.js';
import type { Db } from './db.js';
import { UserError } from './errors.js';
import { MAX_IMPORT_BYTES } from './file-reading.js';
import { outboundFetch } from './outbound.js';
import type { GoogleAccountView } from './shared/api/admin.js';

/**
 * Google Sheets as a source of imported tables (DATA-7): a scheduled import into the team's files, never a live
 * connection. A sheet's ordinary link, as people copy it from the browser, is read as the CSV file Google gives for
 * that tab, which works for every sheet shared with anyone who has its link. A sheet shared with no one else is read
 * with the team's Google service account, when a team lead added one: the person shares the sheet with the
 * account's email, and the platform reads that tab through the Sheets API, read-only.
 *
 * The account's key is sealed and never leaves the server; only its email comes back to the web app. The signed
 * request for a token goes only to Google (the key's token_uri must be a googleapis.com address).
 */

/** A spreadsheet's link: its id, the tab (gid) and whether it is a copy published to the web (/d/e/…), which has its own id. */
export interface SheetLink {
  id: string;
  gid: string | null;
  published: boolean;
}

const SHEET_ID = /^[A-Za-z0-9_-]{20,200}$/;

/** The sheet a docs.google.com address points to, with its tab from #gid= or ?gid=; null for any other address. */
export function sheetLink(url: URL): SheetLink | null {
  if (url.protocol !== 'https:' || url.hostname !== 'docs.google.com' || url.port) return null;
  const m = /^\/spreadsheets\/d\/(e\/)?([^/]+)(?:\/|$)/.exec(url.pathname);
  if (!m || !SHEET_ID.test(m[2]!)) return null;
  const gid = url.searchParams.get('gid') ?? /(?:^#|&)gid=(\d+)/.exec(url.hash)?.[1] ?? null;
  return { id: m[2]!, gid: gid && /^\d{1,12}$/.test(gid) ? gid : null, published: Boolean(m[1]) };
}

/** The address that gives the tab as a CSV file: export for a sheet shared by link, pub for a published copy. */
export function sheetExport(link: SheetLink): URL {
  const base = `https://docs.google.com/spreadsheets/d/${link.published ? 'e/' : ''}${link.id}`;
  if (link.published) {
    const url = new URL(`${base}/pub`);
    if (link.gid) {
      url.searchParams.set('gid', link.gid);
      url.searchParams.set('single', 'true');
    }
    url.searchParams.set('output', 'csv');
    return url;
  }
  const url = new URL(`${base}/export`);
  url.searchParams.set('format', 'csv');
  if (link.gid) url.searchParams.set('gid', link.gid);
  return url;
}

// ---------------------------------------------------------------- the service account

/** A service account's key, as Google gives it (the JSON file), checked. */
export interface ServiceKey {
  email: string;
  privateKey: string;
  tokenUri: string;
}

const TOKEN_URI = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
/** At most this long for a token, and again for each call to the API. */
const CALL_LIMIT_MS = 30_000;
const MAX_KEY = 10_000;

/** The key a lead pasted or picked: Google's JSON file for a service account, whole. */
export function serviceKey(text: unknown): ServiceKey {
  const notJson = () => new UserError("Paste the whole JSON file Google gave for the service account's key.", 'invalid', 'google.key_json');
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_KEY) throw notJson();
  let key: Record<string, unknown>;
  try {
    key = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw notJson();
  }
  if (!key || typeof key !== 'object' || key['type'] !== 'service_account' || typeof key['private_key'] !== 'string' || typeof key['client_email'] !== 'string') {
    throw new UserError("This is not a service account's key: it needs type service_account, client_email and private_key.", 'invalid', 'google.key_kind');
  }
  const tokenUri = typeof key['token_uri'] === 'string' ? key['token_uri'] : TOKEN_URI;
  if (!/^https:\/\/[a-z0-9.-]+\.googleapis\.com\//.test(tokenUri)) throw new UserError("The key's token_uri is not a Google address.", 'invalid', 'google.key_uri');
  return { email: key['client_email'].trim().slice(0, 320), privateKey: key['private_key'], tokenUri };
}

const tokens = new Map<string, { value: string; until: number }>();

/** An access token for the account, read-only on sheets, kept until five minutes before it ends. */
export async function googleToken(key: ServiceKey, signal?: AbortSignal): Promise<string> {
  const id = `${key.email}\n${createHash('sha256').update(key.privateKey).digest('hex')}`;
  const kept = tokens.get(id);
  if (kept && kept.until - Date.now() > 5 * 60_000) return kept.value;
  let signingKey: Awaited<ReturnType<typeof importPKCS8>>;
  try {
    signingKey = await importPKCS8(key.privateKey, 'RS256');
  } catch {
    throw new UserError("The key's private_key could not be read: paste the whole JSON file.", 'invalid', 'google.key_private');
  }
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({ scope: SCOPE })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(key.email)
    .setAudience(key.tokenUri)
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(signingKey);
  let res: Response;
  try {
    res = await outboundFetch(key.tokenUri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
      signal: bounded(signal),
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new UserError('Google could not be reached.', 'invalid', 'google.unreachable');
  }
  const body = (await res.json().catch(() => ({}))) as { access_token?: unknown; expires_in?: unknown; error?: unknown; error_description?: unknown };
  if (!res.ok || typeof body.access_token !== 'string') {
    const why = String(body.error_description ?? body.error ?? res.status).slice(0, 200);
    throw new UserError(`Google refused the service account (${why}): check its key.`, 'invalid', 'google.refused', { p1: why });
  }
  tokens.set(id, { value: body.access_token, until: Date.now() + Number(body.expires_in ?? 3600) * 1000 });
  return body.access_token;
}

function bounded(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(CALL_LIMIT_MS);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** A JSON answer of the API, read up to the size of an import. */
async function readJson(res: Response): Promise<unknown> {
  if (Number(res.headers.get('content-length') ?? 0) > MAX_IMPORT_BYTES) {
    await res.body?.cancel().catch(() => undefined);
    throw new UserError('The file is too large (at most 25 MB).', 'invalid', 'file.too_large', { max: '25 MB' });
  }
  const reader = res.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    if (!reader) break;
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_IMPORT_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new UserError('The file is too large (at most 25 MB).', 'invalid', 'file.too_large', { max: '25 MB' });
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

/** A cell as a CSV file writes it: quoted when it holds a comma, a quote, a line end or spaces at its ends. */
function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'number' ? (Number.isFinite(v) ? String(v) : '') : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Rows as a CSV file, with commas and decimal dots, as the import reads it. */
export function sheetCsv(rows: unknown[][]): Uint8Array {
  return new TextEncoder().encode(rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
}

const fileNamePart = (s: string) =>
  s
    .replace(/[\u0000-\u001f\\/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * One tab of a sheet, read with the service account: numbers as numbers, dates as the sheet shows them. Google
 * answering 403 or 404 means the sheet is not shared with the account (or does not exist).
 */
export async function readSheetWithAccount(link: SheetLink, key: ServiceKey, signal?: AbortSignal): Promise<{ fileName: string; bytes: Uint8Array }> {
  const token = await googleToken(key, signal);
  const call = async (url: URL): Promise<unknown> => {
    let res: Response;
    try {
      res = await outboundFetch(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, signal: bounded(signal) });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw new UserError('Google could not be reached.', 'invalid', 'google.unreachable');
    }
    if (res.status === 403 || res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      throw new UserError(
        `The sheet is not shared with the team's Google service account: share it with ${key.email}, as a viewer.`,
        'invalid',
        'file_source.sheet_denied',
        { p1: key.email },
      );
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new UserError(`Google Sheets answered ${res.status} instead of the sheet.`, 'invalid', 'google.status', { p1: res.status });
    }
    return readJson(res);
  };
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(link.id)}`;
  const metaUrl = new URL(base);
  metaUrl.searchParams.set('fields', 'properties.title,sheets.properties(sheetId,title)');
  const meta = (await call(metaUrl)) as { properties?: { title?: unknown }; sheets?: { properties?: { sheetId?: unknown; title?: unknown } }[] };
  const tabs = (meta.sheets ?? []).map((s) => s.properties ?? {}).filter((p): p is { sheetId: number; title: string } => typeof p.title === 'string');
  const tab = link.gid === null ? tabs[0] : tabs.find((p) => String(p.sheetId) === link.gid);
  if (!tab) throw new UserError('The sheet has no tab with that link: copy the link again from the tab to import.', 'invalid', 'file_source.sheet_tab');
  const valuesUrl = new URL(`${base}/values/${encodeURIComponent(`'${tab.title.replace(/'/g, "''")}'`)}`);
  valuesUrl.searchParams.set('valueRenderOption', 'UNFORMATTED_VALUE');
  valuesUrl.searchParams.set('dateTimeRenderOption', 'FORMATTED_STRING');
  const values = (await call(valuesUrl)) as { values?: unknown };
  const rows = Array.isArray(values.values) ? values.values.filter(Array.isArray) : [];
  const title = typeof meta.properties?.title === 'string' ? fileNamePart(meta.properties.title) : '';
  const fileName = `${[title, fileNamePart(tab.title)].filter(Boolean).join(' - ').slice(0, 195) || 'sheet'}.csv`;
  return { fileName, bytes: sheetCsv(rows as unknown[][]) };
}

// ---------------------------------------------------------------- the team's account

export async function teamGoogleAccount(db: Db, teamId: string): Promise<GoogleAccountView | null> {
  const [row] = await db.query<{ client_email: string; set_by: string | null; set_at: string | Date }>(
    `SELECT g.client_email, u.name AS set_by, g.set_at FROM team_google_accounts g LEFT JOIN users u ON u.id = g.set_by WHERE g.team_id = $1`,
    [teamId],
  );
  return row ? { email: row.client_email, set_by: row.set_by, set_at: new Date(row.set_at).toISOString() } : null;
}

/** The team's key, opened, for a read: null when the team has none. */
export async function teamServiceKey(db: Db, box: SecretBox, teamId: string): Promise<ServiceKey | null> {
  const [row] = await db.query<{ key: string }>('SELECT key FROM team_google_accounts WHERE team_id = $1', [teamId]);
  return row ? serviceKey(box.open(row.key)) : null;
}

/** Sets the team's account, after Google gave a token for it: a key that does not work is never kept. */
export async function setTeamGoogleAccount(db: Db, box: SecretBox, teamId: string, userId: string, text: unknown, signal?: AbortSignal): Promise<GoogleAccountView> {
  const key = serviceKey(text);
  await googleToken(key, signal);
  await db.query(
    `INSERT INTO team_google_accounts (team_id, client_email, key, set_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (team_id) DO UPDATE SET client_email = EXCLUDED.client_email, key = EXCLUDED.key, set_by = EXCLUDED.set_by, set_at = now()`,
    [teamId, key.email, box.seal(JSON.stringify({ type: 'service_account', client_email: key.email, private_key: key.privateKey, token_uri: key.tokenUri })), userId],
  );
  return (await teamGoogleAccount(db, teamId))!;
}

export async function removeTeamGoogleAccount(db: Db, teamId: string): Promise<void> {
  await db.query('DELETE FROM team_google_accounts WHERE team_id = $1', [teamId]);
}
