import { randomBytes } from 'node:crypto';
import { hashToken, type SecretBox } from '../crypto.js';
import type { Db } from '../db.js';

/**
 * The keys of the links to stop receiving a delivery or an investigation's
 * answers. Each person's key goes into every email they get, so it is kept
 * sealed with the installation's key (to be written into the next one) and
 * found by its hash: whoever reads the database cannot stop anybody's mail.
 */

/** The tables that keep a stop key, with what names a row. */
export const STOP_KEYS = [
  { table: 'dashboard_schedule_recipients', key: ['schedule_id', 'user_id'] },
  { table: 'dashboard_schedule_guests', key: ['schedule_id', 'email'] },
  { table: 'analysis_schedule_recipients', key: ['schedule_id', 'user_id'] },
] as const;

/** A new key: what goes into the link, sealed, and its hash. */
export function newStopKey(box: SecretBox): { sealed: string; hash: string } {
  const key = randomBytes(24).toString('base64url');
  return { sealed: box.seal(key), hash: hashToken(key) };
}

/** The key to write into a link, from what is kept: sealed, or still in clear before the platform first started with migration 122. */
export function stopKeyOf(box: SecretBox, kept: string): string {
  return kept.startsWith('v1:') ? box.open(kept) : kept;
}

/** Whether a link's key has the shape of one. */
export const looksLikeStopKey = (key: string) => /^[\w-]{20,64}$/.test(key);

/**
 * Seals the keys still kept in clear (those made before migration 122), once,
 * when the platform starts. Several processes starting together seal each key
 * once: a row already sealed by another is left alone.
 */
export async function sealStopKeys(db: Db, box: SecretBox): Promise<number> {
  let sealed = 0;
  for (const { table, key } of STOP_KEYS) {
    const rows = await db.query<Record<string, string>>(`SELECT ${key.join(', ')}, token FROM ${table} WHERE token NOT LIKE 'v1:%'`);
    for (const row of rows) {
      const where = key.map((k, i) => `${k} = $${i + 3}`).join(' AND ');
      const done = await db.query(`UPDATE ${table} SET token = $1 WHERE token = $2 AND ${where} RETURNING 1`, [box.seal(row.token!), row.token, ...key.map((k) => row[k])]);
      sealed += done.length;
    }
  }
  return sealed;
}
