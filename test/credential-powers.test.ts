import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import mysql from 'mysql2/promise';
import { createClient } from '@clickhouse/client';
import { createConnection, getConnection } from '../src/admin.js';
import { reviewCredentials, testConnection } from '../src/connections.js';
import { clickHousePowers, mysqlPowers, postgresPowers, readGrant } from '../src/connectors/credential-powers.js';
import { createClickHouseConnector } from '../src/connectors/clickhouse.js';
import { createMysqlConnector } from '../src/connectors/mysql.js';
import { createPostgresConnector } from '../src/connectors/postgres.js';
import { ConnectorPool } from '../src/connectors/pool.js';
import type { Connector } from '../src/connectors/types.js';
import { checkParsedQuery, unknownTableFunctions } from '../src/sql-guard.js';
import { buildWorld, fakeFactory, type World } from './helpers.js';

/**
 * What a connection's database user may do besides reading, as its server says
 * it: told when a connection is tested, kept with it, and asked again once a
 * week. The real servers are asked when the environment names them.
 */

describe('what the server says a user may do', () => {
  it('reads the lines of SHOW GRANTS: the privileges without their columns, and what they are on', () => {
    expect(readGrant('GRANT SELECT(a, b), INSERT ON s.t TO reader')).toEqual({ privileges: ['SELECT', 'INSERT'], on: 's.t' });
    expect(readGrant('GRANT SELECT, CREATE VIEW ON `my db`.* TO `r`@`%` WITH GRANT OPTION')).toEqual({ privileges: ['SELECT', 'CREATE VIEW'], on: 'my db.*' });
    expect(readGrant('GRANT writer TO reader')).toBeNull();
    expect(readGrant('REVOKE SELECT ON system.* FROM reader')).toBeNull();
  });

  it('ClickHouse: a user that only reads its databases has none', () => {
    expect(clickHousePowers(['GRANT SELECT ON sales.* TO reader', 'GRANT SHOW TABLES, SHOW COLUMNS, dictGet, CREATE TEMPORARY TABLE ON sales.* TO reader'], 0)).toEqual([]);
  });

  it('ClickHouse: each power by its grants, and what the profile’s readonly takes away', () => {
    expect(clickHousePowers(['GRANT ALL ON *.* TO admin WITH GRANT OPTION'], 0)).toEqual(['write', 'outside', 'admin', 'system']);
    // readonly = 2 refuses changes, not reading a file or another server; readonly = 1 refuses those too.
    expect(clickHousePowers(['GRANT ALL ON *.* TO admin'], 2)).toEqual(['outside', 'system']);
    expect(clickHousePowers(['GRANT ALL ON *.* TO admin'], 1)).toEqual(['system']);
    expect(clickHousePowers(['GRANT ALTER UPDATE ON sales.* TO w'], 0)).toEqual(['write']);
    expect(clickHousePowers(['GRANT CREATE TABLE ON sales.* TO w'], 0)).toEqual(['write']);
    expect(clickHousePowers(['GRANT CREATE ARBITRARY TEMPORARY TABLE ON *.* TO w'], 0)).toEqual([]);
    expect(clickHousePowers(['GRANT ALTER USER, DROP ROLE ON * TO a'], 0)).toEqual(['admin']);
    expect(clickHousePowers(['GRANT SYSTEM RELOAD DICTIONARY ON *.* TO a'], 0)).toEqual(['admin']);
    expect(clickHousePowers(['GRANT URL ON *.* TO r'], 0)).toEqual(['outside']);
    // Since 25.9 the sources are read or written.
    expect(clickHousePowers(['GRANT READ ON S3 TO r'], 2)).toEqual(['outside']);
    expect(clickHousePowers(['GRANT SELECT ON *.* TO r'], 2)).toEqual(['system']);
    expect(clickHousePowers(['GRANT SELECT ON *.* TO r', 'REVOKE SELECT ON system.* FROM r'], 2)).toEqual([]);
    expect(clickHousePowers(['GRANT SELECT ON system.query_log TO r'], 2)).toEqual(['system']);
  });

  it('MySQL and MariaDB', () => {
    expect(mysqlPowers(['GRANT USAGE ON *.* TO `reader`@`%`', 'GRANT SELECT, SHOW VIEW ON `sales`.* TO `reader`@`%`'])).toEqual([]);
    expect(mysqlPowers(['GRANT ALL PRIVILEGES ON *.* TO `root`@`localhost` WITH GRANT OPTION'])).toEqual(['write', 'outside', 'admin', 'system']);
    expect(mysqlPowers(['GRANT ALL PRIVILEGES ON `sales`.* TO `w`@`%`'])).toEqual(['write']);
    expect(mysqlPowers(['GRANT SELECT, INSERT ON `sales`.`orders` TO `w`@`%`'])).toEqual(['write']);
    expect(mysqlPowers(['GRANT FILE ON *.* TO `f`@`%`'])).toEqual(['outside']);
    expect(mysqlPowers(['GRANT PROCESS ON *.* TO `p`@`%`'])).toEqual(['system']);
    expect(mysqlPowers(['GRANT BINLOG_ADMIN,ROLE_ADMIN ON *.* TO `a`@`%`'])).toEqual(['admin']);
    expect(mysqlPowers(['GRANT BINLOG ADMIN ON *.* TO `a`@`%`'])).toEqual(['admin']);
    expect(mysqlPowers(["GRANT SELECT ON *.* TO 'r'@'%'"])).toEqual(['system']);
  });

  it('PostgreSQL answers a row of yes and no', () => {
    expect(postgresPowers([false, false, false, false])).toEqual([]);
    expect(postgresPowers([true, false, false, true])).toEqual(['write', 'system']);
    expect(postgresPowers(undefined)).toEqual([]);
  });
});

describe('table functions the platform does not know', () => {
  // How ClickHouse prints SELECT 1 IN fn(1).
  const tree = (fn: string) => [
    'SelectWithUnionQuery (children 1)',
    ' ExpressionList (children 1)',
    '  SelectQuery (children 1)',
    '   ExpressionList (children 1)',
    '    Function in (children 1)',
    '     ExpressionList (children 2)',
    '      Literal UInt64_1',
    `      Function ${fn} (children 1)`,
    '       ExpressionList (children 1)',
    '        Literal UInt64_1',
  ];

  it('are refused where they would read, once the server says it has them', () => {
    const newer = unknownTableFunctions(['numbers', 'url', 'readEverything']);
    expect([...newer]).toEqual(['readeverything']);
    // Without the server's list it reads as an ordinary function.
    expect(() => checkParsedQuery(tree('readEverything'), ['sales'])).not.toThrow();
    expect(() => checkParsedQuery(tree('readEverything'), ['sales'], newer)).toThrow(/table function readEverything\(\) is not allowed/);
    expect(() => checkParsedQuery(tree('numbers'), ['sales'], newer)).not.toThrow();
  });
});

describe('a stored connection', () => {
  let world: World;
  let powers: string[] | null = ['write'];
  let down = false;
  beforeAll(async () => {
    world = await buildWorld();
    const plain = fakeFactory(world.calls);
    world.services = {
      ...world.services,
      pool: new ConnectorPool(
        {
          clickhouse: (settings, password, context) => ({
            ...plain(settings, password, context),
            listDatabases: async () => {
              if (down) throw new Error('connect ECONNREFUSED');
              return ['sales_db'];
            },
            credentialPowers: async () => {
              if (powers === null) throw new Error('it does not say');
              return powers as never;
            },
          }),
        },
        world.services.pool.box,
      ),
    };
    await createConnection(world.db, world.services.pool.box, { team: 'demo/spain', name: 'wide', kind: 'clickhouse', url: 'http://127.0.0.1:8123', username: 'w', password: 'x', databases: ['sales_db'] });
  });
  afterAll(async () => {
    await world?.db.close();
  });
  const stored = async () => (await getConnection(world.db, 'demo/spain', 'wide')).credential_powers;
  const team = async () => (await world.db.query<{ id: string; slug: string; name: string; organization_id: string }>("SELECT * FROM teams WHERE slug = 'spain'"))[0]! as never;
  const age = () => world.db.query("UPDATE connections SET credential_checked_at = now() - interval '8 days' WHERE name = 'wide'");

  it('is not known until it is asked, and keeps the answer of its last test', async () => {
    expect(await stored()).toBeNull();
    expect((await testConnection(world.services, { ...((await team()) as object), organizationSlug: 'demo' } as never, 'wide')).powers).toEqual(['write']);
    expect(await stored()).toEqual(['write']);
    powers = [];
    await testConnection(world.services, { ...((await team()) as object), organizationSlug: 'demo' } as never, 'wide');
    expect(await stored()).toEqual([]);
  });

  it('is asked again once a week by one process, and keeps what was known when its database does not answer', async () => {
    // Every other connection is asked its first time; then nothing is due.
    while (await reviewCredentials(world.services)) continue;
    powers = ['write', 'admin'];
    expect(await reviewCredentials(world.services)).toBe(0);
    await age();
    const both = await Promise.all([reviewCredentials(world.services), reviewCredentials(world.services)]);
    expect(both.reduce((a, b) => a + b)).toBe(1);
    expect(await stored()).toEqual(['write', 'admin']);
    await age();
    down = true;
    expect(await reviewCredentials(world.services)).toBe(1);
    down = false;
    expect(await stored()).toEqual(['write', 'admin']);
    await age();
    powers = null;
    expect(await reviewCredentials(world.services)).toBe(1);
    expect(await stored()).toEqual(['write', 'admin']);
  });
});

const limits = { timeoutMs: 10_000, maxRows: 100, maxConcurrent: 2 };
async function powersOf(connector: Connector) {
  try {
    return await connector.credentialPowers!();
  } finally {
    await connector.close();
  }
}

const clickhouse = process.env['CLICKHOUSE_TEST_URL'];
describe.skipIf(!clickhouse)('on a real ClickHouse', () => {
  const username = process.env['CLICKHOUSE_TEST_USER'] ?? 'default';
  const password = process.env['CLICKHOUSE_TEST_PASSWORD'] ?? '';
  const ask = (user: string, pass: string) => powersOf(createClickHouseConnector({ url: clickhouse!, username: user, ...limits }, pass));

  it('tells a reader from a user whose role writes, and from the administrator', async () => {
    const admin = createClient({ url: clickhouse!, username, password });
    try {
      for (const query of [
        'DROP USER IF EXISTS pt_powers_reader, pt_powers_role, pt_powers_strict',
        'DROP ROLE IF EXISTS `pt powers writer`',
        'CREATE ROLE `pt powers writer`',
        'GRANT INSERT, ALTER UPDATE ON pt_powers.* TO `pt powers writer`',
        "CREATE USER pt_powers_reader IDENTIFIED BY 'x' SETTINGS readonly = 2",
        'GRANT SELECT ON pt_powers.* TO pt_powers_reader',
        "CREATE USER pt_powers_role IDENTIFIED BY 'x'",
        'GRANT SELECT ON pt_powers.* TO pt_powers_role',
        'GRANT `pt powers writer` TO pt_powers_role',
        "CREATE USER pt_powers_strict IDENTIFIED BY 'x' SETTINGS readonly = 1",
        'GRANT SELECT, INSERT, FILE ON *.* TO pt_powers_strict',
      ]) {
        await admin.command({ query });
      }
      expect(await ask('pt_powers_reader', 'x')).toEqual([]);
      expect(await ask('pt_powers_role', 'x')).toEqual(['write']);
      expect(await ask('pt_powers_strict', 'x')).toEqual(['system']);
      expect(await ask(username, password)).toEqual(['write', 'outside', 'admin', 'system']);
    } finally {
      await admin.command({ query: 'DROP USER IF EXISTS pt_powers_reader, pt_powers_role, pt_powers_strict' });
      await admin.command({ query: 'DROP ROLE IF EXISTS `pt powers writer`' });
      await admin.close();
    }
  });
});

const postgres = process.env['TEST_POSTGRES'];
describe.skipIf(!postgres)('on a real PostgreSQL', () => {
  it('tells a reader from a user that writes, one that reads files through a role, and the superuser', async () => {
    const u = new URL(postgres!);
    const admin = new pg.Client({ connectionString: postgres! });
    await admin.connect();
    const drop = 'DROP SCHEMA IF EXISTS pt_powers CASCADE; DROP ROLE IF EXISTS pt_powers_reader; DROP ROLE IF EXISTS pt_powers_writer; DROP ROLE IF EXISTS pt_powers_files';
    const ask = (user: string, pass: string) => powersOf(createPostgresConnector({ url: `postgres://${u.host}/postgres`, username: user, ...limits }, pass));
    try {
      await admin.query(drop);
      await admin.query(`CREATE SCHEMA pt_powers; CREATE TABLE pt_powers.orders (id int);
        CREATE ROLE pt_powers_reader LOGIN PASSWORD 'x'; CREATE ROLE pt_powers_writer LOGIN PASSWORD 'x'; CREATE ROLE pt_powers_files LOGIN PASSWORD 'x' NOINHERIT;
        GRANT USAGE ON SCHEMA pt_powers TO pt_powers_reader, pt_powers_writer; GRANT SELECT ON pt_powers.orders TO pt_powers_reader; GRANT UPDATE ON pt_powers.orders TO pt_powers_writer;
        GRANT pg_read_server_files, pg_monitor TO pt_powers_files`);
      expect(await ask('pt_powers_reader', 'x')).toEqual([]);
      expect(await ask('pt_powers_writer', 'x')).toEqual(['write']);
      expect(await ask('pt_powers_files', 'x')).toEqual(['outside', 'system']);
      expect(await ask(decodeURIComponent(u.username), decodeURIComponent(u.password))).toEqual(['write', 'outside', 'admin', 'system']);
    } finally {
      await admin.query(drop);
      await admin.end();
    }
  });
});

for (const [name, address] of [['MySQL', process.env['TEST_MYSQL']], ['MariaDB', process.env['TEST_MARIADB']]] as const) {
  describe.skipIf(!address)(`on a real ${name}`, () => {
    it('tells a reader from a user whose role writes, and from the administrator', async () => {
      const u = new URL(address!);
      const admin = await mysql.createConnection({ uri: address!, multipleStatements: true, ...(name === 'MySQL' ? { ssl: { rejectUnauthorized: false } } : {}) });
      const drop = "DROP USER IF EXISTS 'pt_powers_reader'@'%', 'pt_powers_role'@'%'; DROP ROLE IF EXISTS pt_powers_writer; DROP DATABASE IF EXISTS pt_powers;";
      const ask = (user: string, pass: string) => powersOf(createMysqlConnector({ url: `mysql://${u.host}?ssl=${name === 'MySQL'}`, username: user, ...limits }, pass));
      try {
        await admin.query(drop);
        await admin.query(`CREATE DATABASE pt_powers; CREATE ROLE pt_powers_writer; GRANT INSERT ON pt_powers.* TO pt_powers_writer;
          CREATE USER 'pt_powers_reader'@'%' IDENTIFIED BY 'x'; GRANT SELECT ON pt_powers.* TO 'pt_powers_reader'@'%';
          CREATE USER 'pt_powers_role'@'%' IDENTIFIED BY 'x'; GRANT pt_powers_writer TO 'pt_powers_role'@'%';
          SET DEFAULT ROLE pt_powers_writer ${name === 'MySQL' ? 'TO' : 'FOR'} 'pt_powers_role'@'%';`);
        expect(await ask('pt_powers_reader', 'x')).toEqual([]);
        expect(await ask('pt_powers_role', 'x')).toEqual(['write']);
        expect(await ask(decodeURIComponent(u.username), decodeURIComponent(u.password))).toEqual(['write', 'outside', 'admin', 'system']);
      } finally {
        await admin.query(drop);
        await admin.end();
      }
    });
  });
}
