import { CREDENTIAL_POWERS, type CredentialPower } from '../shared/credential-powers.js';

/**
 * What a database user may do besides reading, from what the server says of
 * it: the lines of SHOW GRANTS (ClickHouse, MySQL and MariaDB), or a row of
 * yes and no (PostgreSQL). Only what the server grants is read: nothing is
 * tried.
 */

/** The privileges of one line, in capitals and without the columns they are limited to, and what they are on. */
interface Grant {
  privileges: string[];
  on: string;
}

/** "GRANT a, b(x, y) ON target TO who": null for a line that grants a role (no target), or takes something away. */
export function readGrant(line: string): Grant | null {
  const m = /^\s*GRANT\s+([\s\S]+?)\s+ON\s+([\s\S]+?)\s+TO\s/i.exec(line);
  if (!m) return null;
  const privileges = m[1]!
    .replace(/\([^)]*\)/g, '')
    .split(',')
    .map((p) => p.trim().replace(/\s+/g, ' ').toUpperCase())
    .filter(Boolean);
  // MySQL quotes the names it prints; ClickHouse only those that need it.
  return { privileges, on: m[2]!.replace(/[`"]/g, '') };
}

const inOrder = (found: ReadonlySet<CredentialPower>): CredentialPower[] => CREDENTIAL_POWERS.filter((p) => found.has(p));

/** ClickHouse's sources: each reads files or another server (the access types under SOURCES; READ on one of them since 25.9). */
const CLICKHOUSE_SOURCES = /^(SOURCES|READ|FILE|URL|REMOTE|MONGO|REDIS|MYSQL|POSTGRES|SQLITE|ODBC|JDBC|HDFS|S3|HIVE|AZURE|KAFKA|NATS|RABBITMQ|ARROW ?FLIGHT|YTSAURUS)$/;
/** Users, roles and their rules, whatever is done to them (CREATE USER, ALTER QUOTA). */
const CLICKHOUSE_ENTITY = / (USER|ROLE|ROW POLICY|QUOTA|SETTINGS PROFILE|MASKING POLICY)$/;
const CLICKHOUSE_ADMIN = /^(ACCESS MANAGEMENT|ROLE ADMIN|SET DEFINER|ALLOW SQL SECURITY NONE|BACKUP|KILL .*|SYSTEM( .*)?)$/;
/** A temporary table lives in the session: creating one changes nothing. */
const CLICKHOUSE_WRITES = /^(INSERT|ALTER|CREATE(?!.* TEMPORARY)|DROP|UNDROP|TRUNCATE|OPTIMIZE|WRITE|MOVE PARTITION)( .*)?$/;

/**
 * readonly: the setting of the user's own profile. With 1 or 2 the server refuses every change, whatever is granted;
 * with 1 also reading files and other servers.
 */
export function clickHousePowers(lines: readonly string[], readonly: number): CredentialPower[] {
  const found = new Set<CredentialPower>();
  for (const line of lines) {
    const grant = readGrant(line);
    if (!grant) continue;
    const everywhere = /^\*(\.\*)?$/.test(grant.on);
    for (const p of grant.privileges) {
      const all = p === 'ALL';
      const entity = CLICKHOUSE_ENTITY.test(p);
      if (readonly === 0 && (all || (!entity && CLICKHOUSE_WRITES.test(p)))) found.add('write');
      if (readonly !== 1 && ((all && everywhere) || CLICKHOUSE_SOURCES.test(p))) found.add('outside');
      if (readonly === 0 && ((all && everywhere) || entity || CLICKHOUSE_ADMIN.test(p))) found.add('admin');
      if ((all || p === 'SELECT') && (everywhere || /^system\./i.test(grant.on))) found.add('system');
    }
  }
  // Everything but the system tables is a way to grant them all: GRANT SELECT ON *.*, then REVOKE SELECT ON system.*
  if (lines.some((l) => /^\s*REVOKE\s+(ALL|SELECT)\s+ON\s+system\.\*/i.test(l))) found.delete('system');
  return inOrder(found);
}

const MYSQL_WRITES = /^(INSERT|UPDATE|DELETE|DELETE HISTORY|DELETE VERSIONING ROWS|CREATE|DROP|ALTER|INDEX|TRIGGER|EVENT|CREATE VIEW|CREATE ROUTINE|ALTER ROUTINE)$/;
/** Privileges on the whole server; the dynamic ones of MySQL 8 are written with underscores (BINLOG_ADMIN), MariaDB's with spaces (BINLOG ADMIN). */
const MYSQL_ADMIN = /^(SUPER|SHUTDOWN|RELOAD|CREATE USER|CREATE ROLE|DROP ROLE|CREATE TABLESPACE|SET USER|SYSTEM_USER|SET_USER_ID|SET_ANY_DEFINER|\w+_ADMIN|[A-Z ]+ ADMIN)$/;

export function mysqlPowers(lines: readonly string[]): CredentialPower[] {
  const found = new Set<CredentialPower>();
  for (const line of lines) {
    const grant = readGrant(line);
    if (!grant) continue;
    const everywhere = grant.on === '*.*';
    for (const p of grant.privileges) {
      const all = p === 'ALL' || p === 'ALL PRIVILEGES';
      if (all || MYSQL_WRITES.test(p)) found.add('write');
      if (everywhere && (all || p === 'FILE' || p === 'FEDERATED ADMIN')) found.add('outside');
      if (everywhere && (all || MYSQL_ADMIN.test(p))) found.add('admin');
      if ((everywhere && (all || p === 'PROCESS' || p === 'SELECT')) || (/^(mysql|performance_schema)\./.test(grant.on) && (all || p === 'SELECT'))) found.add('system');
    }
  }
  return inOrder(found);
}

/** One row of four yes or no, in the order of CREDENTIAL_POWERS. A member of a role that has a power has it: SET ROLE gives it. */
export const POSTGRES_POWERS_SQL = `SELECT
    r.rolsuper OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
         AND has_table_privilege(c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')),
    r.rolsuper OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles f WHERE f.rolname IN ('pg_read_server_files', 'pg_write_server_files', 'pg_execute_server_program') AND pg_has_role(f.oid, 'MEMBER')),
    r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication,
    r.rolsuper OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles f WHERE f.rolname IN ('pg_read_all_stats', 'pg_monitor') AND pg_has_role(f.oid, 'MEMBER'))
  FROM pg_catalog.pg_roles r WHERE r.rolname = current_user`;

export function postgresPowers(row: readonly unknown[] | undefined): CredentialPower[] {
  return CREDENTIAL_POWERS.filter((_, i) => row?.[i] === true);
}
