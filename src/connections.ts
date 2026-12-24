import {
  CONNECTION_DEFAULTS,
  checkConnectionHost,
  checkConnectionLimits,
  checkConnectionName,
  connectionKind,
  connectionUrl,
  createConnection,
  getConnection,
  updateConnection,
  recordPowers,
  type ConnectionRow,
  type TeamRef,
} from './admin.js';
import { AGENT_KINDS, agentReaches } from './agents/protocol.js';
import { findAgent } from './agents/service.js';
import { setAreaAccess } from './connection-access.js';
import type { ConnectorPool } from './connectors/pool.js';
import { pluginKind, usesCredentials } from './connectors/kinds.js';
import { MYSQL_NEEDS_TLS } from './connectors/sql-values.js';
import type { Db } from './db.js';
import { UserError } from './errors.js';
import { errorText, log } from './log.js';
import type { CredentialPower } from './shared/credential-powers.js';

/**
 * The rules of a team's connections to its databases, whoever asks: the
 * administration, the command line, a future API. Which credential may be
 * sent where (a stored password only to the address, user and agent it was
 * saved for), whether the address is one a database may have, which
 * databases the credential reaches and which of them the team uses.
 */

export interface ConnectionServices {
  db: Db;
  pool: ConnectorPool;
}

/**
 * Who asks. The administration (the default) hides what the other end
 * answered: the address is whatever the lead typed, and the answer may be an
 * internal service's page. An operator at the server's console (the command
 * line) reads the driver's own words, and may save a connection before
 * choosing its databases.
 */
export interface ConnectionAsker {
  operator?: boolean;
  /** A check the asker leaves before it answers stops reading the catalog. */
  signal?: AbortSignal | undefined;
}

/** What may change in a connection, as typed. A field left out keeps what is stored. */
export interface ConnectionChange {
  name?: string | undefined;
  url?: string | undefined;
  username?: string | undefined;
  password?: string | undefined;
  /** The team's agent that reaches the database, by name; null or empty: none, the platform reaches it itself; left out: as stored. */
  agent?: string | null | undefined;
  databases?: string[] | undefined;
  timeoutMs?: number | undefined;
  maxRows?: number | undefined;
  maxConcurrent?: number | undefined;
}

/** A credential to try: where, as whom, with which password, through which agent. */
export interface ConnectionTarget {
  url: string;
  username: string;
  password: string;
  agentId: string | null;
}

/**
 * Why a connection could not be made, in words that say what to check and
 * nothing of what the other end answered (it may not be a database at all).
 */
export function connectionProblem(err: unknown): { code: string; text: string } {
  const message = err instanceof Error ? err.message : String(err);
  const status = (err as { code?: unknown; statusCode?: unknown } | null)?.statusCode;
  if (/ECONNREFUSED/i.test(message)) return { code: 'connection.refused', text: 'nothing answers at that address and port.' };
  if (/ENOTFOUND|EAI_AGAIN/i.test(message)) return { code: 'connection.unknown_host', text: 'the host name is not known.' };
  if (/ETIMEDOUT|timeout|timed out|EHOSTUNREACH|ENETUNREACH/i.test(message)) return { code: 'connection.timeout', text: 'the server did not answer in time.' };
  const sqlCode = (err as { code?: unknown } | null)?.code;
  // ClickHouse's 516, PostgreSQL's 28P01 and 28000, MySQL's 1045 (ER_ACCESS_DENIED_ERROR).
  const refused =
    /Authentication failed|password is incorrect|AUTHENTICATION_FAILED|REQUIRED_PASSWORD|\b516\b|password authentication failed|role .{1,100} does not exist|Access denied for user/i.test(message) ||
    sqlCode === '28P01' ||
    sqlCode === '28000' ||
    sqlCode === 'ER_ACCESS_DENIED_ERROR';
  // MySQL 8 checks the password over TLS only (caching_sha2_password): the address must ask for it.
  if (MYSQL_NEEDS_TLS.test(message)) {
    return { code: 'connection.mysql_tls', text: 'the server checks passwords only over an encrypted connection: add ?ssl=true to the address.' };
  }
  if (refused || status === 401 || status === 403) {
    return { code: 'connection.rejected', text: 'the server refused the user or the password.' };
  }
  if (/self[- ]signed|certificate|SSL|TLS/i.test(message)) return { code: 'connection.tls', text: 'the secure connection could not be set up (check https and the certificate).' };
  return {
    code: 'connection.failed',
    text: 'the server did not answer as that kind of database does. Check the address and the port (8123 or 8443 for ClickHouse, 5432 for PostgreSQL, 3306 for MySQL).',
  };
}

/** The host of an address for the log: never what may stand before it (a user and password typed in it). */
function hostOf(url: string): string {
  try {
    return new URL(url).host || connectionKind(url);
  } catch {
    return 'unreadable';
  }
}

/** What a credential reaches and may do: the databases it can read, and what it can do besides reading (null: its server does not tell). */
export interface Reach {
  databases: string[];
  powers: CredentialPower[] | null;
}

/**
 * What a credential reaches, directly or through an agent, without saving
 * anything. Its address is checked first, every time: one saved before
 * an address was refused (a link-local one) is not reached by a test either.
 */
export async function reachOf(pool: ConnectorPool, target: ConnectionTarget, asker: ConnectionAsker = {}): Promise<Reach> {
  await checkConnectionHost(target.url);
  const probe = pool.probe(
    connectionKind(target.url),
    { url: target.url, username: target.username, timeoutMs: 20_000, maxRows: CONNECTION_DEFAULTS.maxRows, maxConcurrent: 1 },
    target.password,
    target.agentId,
  );
  const heard = asker.signal ? { signal: asker.signal } : {};
  try {
    const databases = await probe.listDatabases(heard);
    // Said beside the rest and never in its way: a server (or an agent of an earlier version) that does not answer this leaves it unknown.
    const powers = await (probe.credentialPowers?.(heard) ?? Promise.resolve(null)).catch((err: unknown) => {
      log.info('connection-check', 'What a database user may do could not be read', { kind: connectionKind(target.url), error: errorText(err) });
      return null;
    });
    return { databases, powers };
  } catch (err) {
    // The agent's own words: it is not connected, or does not reach that address.
    if (err instanceof UserError && /^(agent\.|connection\.agent_)/.test(err.code ?? '')) throw err;
    const as = target.username ? ` as ${target.username}` : '';
    if (asker.operator) {
      const words = err instanceof Error ? err.message : String(err);
      throw new UserError(`Could not connect to ${target.url}${as}: ${words}`, 'invalid', 'connection.plugin_failed', { p1: target.url, p2: words });
    }
    // What the other end answered stays in the server's log.
    log.warn('connection-check', 'A connection could not be reached', { kind: connectionKind(target.url), host: hostOf(target.url), error: errorText(err) });
    // A plugin's connector says what is wrong in its own words (its code is the server's own, allowed by whoever runs it).
    if (pluginKind(connectionKind(target.url)) && err instanceof UserError) {
      throw new UserError(`Could not connect to ${target.url}: ${err.message.slice(0, 300)}`, 'invalid', 'connection.plugin_failed', {
        p1: target.url,
        p2: err.message.slice(0, 300),
      });
    }
    const reason = connectionProblem(err);
    throw new UserError(`Could not connect to ${target.url} as ${target.username}: ${reason.text}`, 'invalid', reason.code, { p1: target.url, p2: target.username });
  } finally {
    await probe.close().catch(() => undefined);
  }
}

/** The databases the credential reaches besides those chosen; one chosen that it does not reach is refused. */
export function otherDatabases(found: string[], chosen: string[]): string[] {
  const missing = chosen.filter((d) => !found.includes(d));
  if (missing.length) throw new UserError(`The credential does not reach: ${missing.join(', ')}.`, 'invalid', 'connection.missing_dbs', { p1: missing.join(', ') });
  return found.filter((d) => !chosen.includes(d));
}

/**
 * The team's agent a change names (null: none, the platform reaches the
 * database itself), or what the stored connection has when it names none.
 * Agents reach databases on a server (agentReaches), not files.
 */
async function agentOf(db: Db, team: TeamRef, change: ConnectionChange, url: string | undefined, stored?: { agent_id?: string | null } | null): Promise<string | null> {
  if (change.agent === undefined) return stored?.agent_id ?? null;
  const name = change.agent?.trim() ?? '';
  if (!name) return null;
  const agent = await findAgent(db, team.id, name);
  if (url && !agentReaches(connectionKind(url))) {
    throw new UserError('An agent reaches databases on a server (ClickHouse, PostgreSQL, MySQL, and kinds plugins add, such as SQL Server), not files.', 'invalid', 'connection.agent_kind');
  }
  return agent.id;
}

/** The connection of imported files has no address or credential: its tables change by importing files. */
function filesConnection() {
  return new UserError('This connection holds the files the team imported. Import, replace or delete files instead.', 'invalid', 'connection.files');
}

/**
 * The credential a change asks to try: the one typed now, or the stored one
 * of an existing connection. A stored password is only sent to the address,
 * user and agent it was saved for; a new address, user or agent needs the
 * password typed again, so a saved password can never be sent to a server
 * someone else chooses (the same address in another network is another server).
 */
export async function credentialOf(services: ConnectionServices, team: TeamRef, change: ConnectionChange): Promise<ConnectionTarget> {
  const { db, pool } = services;
  const stored = change.name ? await getConnection(db, team, change.name).catch(() => null) : null;
  const url = change.url !== undefined ? connectionUrl(change.url) : stored?.settings.url;
  if (url) await checkConnectionHost(url);
  const username = change.username?.trim() || stored?.settings.username;
  const agentId = await agentOf(db, team, change, url, stored);
  // A kind without credentials (a plugin's file database) has neither user nor password, so no saved password to keep from a new address.
  if (url && !usesCredentials(connectionKind(url))) return { url, username: '', password: '', agentId };
  const sameTarget = Boolean(stored && url === stored.settings.url && username === stored.settings.username && agentId === (stored.agent_id ?? null));
  if (change.password === undefined && stored && !sameTarget) {
    throw new UserError('Type the password again: a saved password is only used with the address and user it was saved for.', 'invalid', 'connection.password_again');
  }
  const password = change.password ?? (stored && sameTarget ? pool.box.open(stored.secret) : undefined);
  if (!url || !username || password === undefined) throw new UserError('Give the address, the database user and the password.', 'invalid', 'connection.credential_required');
  return { url, username, password, agentId };
}

/** What a credential reaches and may do, typed now or stored, saving nothing. */
export async function checkConnection(services: ConnectionServices, team: TeamRef, change: ConnectionChange, asker: ConnectionAsker = {}): Promise<Reach> {
  const target = await credentialOf(services, team, change);
  return reachOf(services.pool, target, asker);
}

const noDatabases = () => new UserError('Choose at least one database for the team.', 'invalid', 'connection.no_databases');

/**
 * Saves a new connection once its credential reaches every database chosen.
 * What costs nothing to check goes before the probe, which can take 20
 * seconds. found: what the credential reaches; extra: those of them not chosen.
 */
export async function createCheckedConnection(
  services: ConnectionServices,
  team: TeamRef,
  change: ConnectionChange & { name: string; url: string },
  asker: ConnectionAsker = {},
): Promise<{ found: string[]; extra: string[]; powers: CredentialPower[] | null }> {
  const url = connectionUrl(change.url);
  const kind = connectionKind(url);
  const credentials = usesCredentials(kind);
  const username = credentials ? (change.username ?? '').trim() : '';
  const password = credentials ? (change.password ?? '') : '';
  const databases = change.databases ?? [];
  // The command line may save a connection first and choose its databases after.
  if (!databases.length && !asker.operator) throw noDatabases();
  checkConnectionName(change.name);
  checkConnectionLimits(change);
  if (credentials && !username) throw new UserError('The connection needs a database user.', 'invalid', 'connection.user_required');
  const agentId = await agentOf(services.db, team, change, url);
  const { databases: found, powers } = await reachOf(services.pool, { url, username, password, agentId }, asker);
  const extra = otherDatabases(found, databases);
  await createConnection(services.db, services.pool.box, {
    team,
    name: change.name,
    kind,
    url,
    username,
    password,
    databases,
    agentId,
    powers,
    ...(change.timeoutMs ? { timeoutMs: change.timeoutMs } : {}),
    ...(change.maxRows ? { maxRows: change.maxRows } : {}),
    ...(change.maxConcurrent ? { maxConcurrent: change.maxConcurrent } : {}),
  });
  return { found, extra: databases.length ? extra : [], powers };
}

/**
 * Changes a connection once the credential it will use reaches every database
 * it will use: the one typed now, or the stored one for the same address,
 * user and agent. found: what the credential reaches; extra: those not used.
 */
export async function updateCheckedConnection(
  services: ConnectionServices,
  team: TeamRef,
  name: string,
  change: ConnectionChange,
  asker: ConnectionAsker = {},
): Promise<{ found: string[]; extra: string[]; powers: CredentialPower[] | null }> {
  const conn = await getConnection(services.db, team, name);
  if (conn.kind === 'files') throw filesConnection();
  if (change.databases && !change.databases.length) throw noDatabases();
  checkConnectionLimits(change);
  const target = await credentialOf(services, team, { ...change, name });
  const { databases: found, powers } = await reachOf(services.pool, target, asker);
  const extra = otherDatabases(found, change.databases ?? conn.databases);
  await updateConnection(services.db, services.pool.box, {
    team,
    name,
    ...(change.url !== undefined ? { url: target.url } : {}),
    ...(change.username !== undefined ? { username: target.username } : {}),
    ...(change.password !== undefined ? { password: target.password } : {}),
    ...(change.databases ? { databases: change.databases } : {}),
    ...(change.agent !== undefined ? { agentId: target.agentId } : {}),
    powers,
    ...(change.timeoutMs ? { timeoutMs: change.timeoutMs } : {}),
    ...(change.maxRows ? { maxRows: change.maxRows } : {}),
    ...(change.maxConcurrent ? { maxConcurrent: change.maxConcurrent } : {}),
  });
  return { found, extra, powers };
}

/** A stored connection's own credential, to try it. */
const storedTarget = (pool: ConnectorPool, conn: ConnectionRow): ConnectionTarget => ({ url: conn.settings.url, username: conn.settings.username, password: pool.box.open(conn.secret), agentId: conn.agent_id ?? null });

/** What a stored connection reaches now: the databases the team uses that it no longer reaches, and the others it reaches. */
export async function testConnection(
  services: ConnectionServices,
  team: TeamRef,
  name: string,
  asker: ConnectionAsker = {},
): Promise<{ found: string[]; missing: string[]; extra: string[]; powers: CredentialPower[] | null }> {
  const conn = await getConnection(services.db, team, name);
  if (conn.kind === 'files') return { found: conn.databases, missing: [], extra: [], powers: null };
  const { databases: found, powers } = await reachOf(services.pool, storedTarget(services.pool, conn), asker);
  await recordPowers(services.db, conn.id, powers);
  return { found, missing: conn.databases.filter((d) => !found.includes(d)), extra: found.filter((d) => !conn.databases.includes(d)), powers };
}

/**
 * How an area reads a connection: with a database user of its own ('own'),
 * whose credential must work at the connection's address, or not at all
 * ('none'). missing: the team's databases that user does not reach, where
 * the area's queries will fail, as its rules may want. The area's former
 * connector is not used again.
 */
export async function setAreaCredential(
  services: ConnectionServices,
  team: TeamRef,
  input: { connection: string; area: string; access: unknown; username?: string | undefined; password?: string | undefined; by: string },
): Promise<{ access: 'own' | 'none'; missing: string[] }> {
  const { db, pool } = services;
  const conn = await getConnection(db, team, input.connection);
  const access = input.access;
  if (access !== 'own' && access !== 'none') throw new UserError('access must be "own" or "none".', 'invalid', 'connection.bad_access');
  let missing: string[] = [];
  if (access === 'own') {
    if (conn.kind === 'files') {
      throw new UserError('Imported files have no database users: an area either reads them all or has no access.', 'invalid', 'connection.files_access');
    }
    const username = input.username?.trim() ?? '';
    const password = input.password ?? '';
    if (!username || !password) throw new UserError('Give the database user of the area, and its password.', 'invalid', 'connection.access_credential');
    const { databases: found, powers } = await reachOf(pool, { url: conn.settings.url, username, password, agentId: conn.agent_id ?? null });
    missing = conn.databases.filter((d) => !found.includes(d));
    await setAreaAccess(db, pool.box, { teamId: team.id, conn, area: input.area, access, username, password, powers, by: input.by });
  } else {
    await setAreaAccess(db, pool.box, { teamId: team.id, conn, area: input.area, access, by: input.by });
  }
  pool.forget(conn.id);
  return { access, missing };
}

/** How often what a stored connection's database user may do is asked again: grants change where the platform does not see it. */
const POWERS_EVERY_DAYS = 7;
/** Connections asked in one go: the others wait for the next look. */
const POWERS_BATCH = 5;

/**
 * Asks again what the database users of stored connections may do, those not asked in a week (or ever: connections
 * from before the platform asked). Each is claimed by the process that takes it, so two of them never ask for the
 * same one. A database that does not answer keeps what was known, until its turn comes again.
 */
export async function reviewCredentials(services: ConnectionServices): Promise<number> {
  const due = await services.db.query<ConnectionRow>(
    `UPDATE connections SET credential_checked_at = now()
      WHERE id IN (SELECT id FROM connections
                    WHERE kind = ANY($1::text[]) AND (credential_checked_at IS NULL OR credential_checked_at < now() - make_interval(days => $2))
                    ORDER BY credential_checked_at NULLS FIRST LIMIT $3 FOR UPDATE SKIP LOCKED)
      RETURNING *`,
    [AGENT_KINDS, POWERS_EVERY_DAYS, POWERS_BATCH],
  );
  for (const conn of due) {
    try {
      const { powers } = await reachOf(services.pool, storedTarget(services.pool, conn));
      // A server that answers and does not say leaves what was known, as one that does not answer.
      if (powers) await recordPowers(services.db, conn.id, powers);
    } catch (err) {
      log.info('connection-check', 'What a connection may do could not be asked now', { connection: conn.id, error: errorText(err) });
    }
  }
  return due.length;
}

/** Looks for connections to ask every hour. The timer never keeps the process alive. */
export function startCredentialReviews(services: ConnectionServices, everyMs = 60 * 60_000): NodeJS.Timeout {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void reviewCredentials(services)
      .catch((err: unknown) => log.error('connection-check', 'The review of database users failed', err))
      .finally(() => {
        running = false;
      });
  }, everyMs);
  timer.unref();
  return timer;
}
