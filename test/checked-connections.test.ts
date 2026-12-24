import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { createServer as createTcpServer, type AddressInfo, type Server as TcpServer } from 'node:net';
import { createClickHouseConnector } from '../src/connectors/clickhouse.js';
import { createMysqlConnector } from '../src/connectors/mysql.js';
import { createPostgresConnector } from '../src/connectors/postgres.js';
import type { ConnectionSettings, Connector } from '../src/connectors/types.js';
import { databaseFetch, setOutboundPolicy } from '../src/outbound.js';
import { PluginRegistry } from '../src/plugins.js';
import { ServerPlugins } from '../src/server-plugins.js';

/**
 * Every client of a database checks where a name leads when it connects, not
 * only when the connection was saved: "rebound.test" answered well then, and
 * now leads to a cloud machine's metadata service. "fine.test" leads to this
 * machine, where something listens.
 */

vi.mock('node:dns', async (original) => {
  const dns = await original<typeof import('node:dns')>();
  const places: Record<string, string> = { 'rebound.test': '169.254.169.254', 'fine.test': '127.0.0.1' };
  const lookup = (host: string, options: { all?: boolean }, callback: (err: Error | null, addresses: { address: string; family: number }[]) => void) => {
    const address = places[host];
    if (!address) return (dns.lookup as unknown as (...a: unknown[]) => void)(host, options, callback);
    callback(null, [{ address, family: 4 }]);
  };
  return { ...dns, lookup, default: { ...dns, lookup } };
});

const settings = (url: string): ConnectionSettings => ({ url, username: 'reader', timeoutMs: 3_000, maxRows: 10, maxConcurrent: 1 });
const query = { maxRows: 1, timeoutMs: 3_000 };

let web: Server;
let tcp: TcpServer;
let webPort: number;
let tcpPort: number;
const requests: string[] = [];
let sockets = 0;
let factories: ReturnType<ServerPlugins['factories']>;

beforeAll(async () => {
  web = createServer((req, res) => {
    requests.push(req.headers.host ?? '');
    res.setHeader('content-type', 'application/json');
    res.end('[1]\n');
  });
  // Whoever connects is let in and told nothing: what matters is that the connection arrived.
  tcp = createTcpServer((socket) => {
    sockets++;
    socket.on('error', () => undefined);
    socket.end();
  });
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', r));
  await new Promise<void>((r) => tcp.listen(0, '127.0.0.1', r));
  webPort = (web.address() as AddressInfo).port;
  tcpPort = (tcp.address() as AddressInfo).port;
  const plugins = await ServerPlugins.load(PluginRegistry.load('plugins'), ['snowflake', 'bigquery', 'sqlserver'], () => undefined);
  factories = plugins.factories();
});
afterAll(() => {
  web.closeAllConnections();
  web.close();
  tcp.close();
});

/** What a connection says of a query, and whether anything arrived where it should have. */
async function ask(connector: Connector): Promise<string> {
  try {
    await connector.query('SELECT 1', query);
    return 'answered';
  } catch (err) {
    return (err as Error).message;
  } finally {
    await connector.close();
  }
}

describe('a name that leads to the metadata service when it connects', () => {
  it('reaches nothing with ClickHouse, over HTTP or HTTPS, and another name is reached', async () => {
    expect(await ask(createClickHouseConnector(settings('http://rebound.test:80'), 'x'))).toMatch(/Cannot reach the database server \(rebound\.test leads to an address the platform does not reach\)/);
    expect(await ask(createClickHouseConnector(settings('https://rebound.test'), 'x'))).toMatch(/rebound\.test leads to an address the platform does not reach/);
    expect(requests).toEqual([]);
    await ask(createClickHouseConnector(settings(`http://fine.test:${webPort}`), 'x'));
    expect(requests.length).toBeGreaterThan(0);
    expect(new Set(requests)).toEqual(new Set([`fine.test:${webPort}`]));
  });

  it.each([
    ['PostgreSQL', (host: string) => createPostgresConnector(settings(`postgres://${host}/sales`), 'x')],
    ['MySQL', (host: string) => createMysqlConnector(settings(`mysql://${host}/sales`), 'x')],
    ['SQL Server', (host: string) => factories['sqlserver']!(settings(`sqlserver://${host}/sales`), 'x')],
  ])('reaches nothing with %s, and another name is reached', async (_name, connector) => {
    const before = sockets;
    expect(await ask(connector('rebound.test'))).toMatch(/leads to an address the platform does not reach/);
    expect(sockets).toBe(before);
    expect(await ask(connector(`fine.test:${tcpPort}`))).not.toBe('answered');
    expect(sockets).toBeGreaterThan(before);
  });

  it('reaches nothing with a plugin that speaks HTTP, whatever private networks are open', async () => {
    const before = requests.length;
    // An address of its own in the options, which the check made when a connection is saved does not read.
    const snowflake = factories['snowflake']!(settings('snowflake://my-account/SALES?warehouse=WH&endpoint=https://rebound.test'), 'token');
    expect(await ask(snowflake)).toMatch(/reserved for the machine itself|does not reach/);
    await expect(databaseFetch('http://rebound.test/')).rejects.toThrow();
    await expect(databaseFetch('http://169.254.169.254/latest/')).rejects.toThrow(/reserved for the machine itself/);
    // A database lives on a private network: closing those to other requests does not close it.
    setOutboundPolicy({ privateNetworks: false });
    try {
      expect((await databaseFetch(`http://fine.test:${webPort}/`)).status).toBe(200);
    } finally {
      setOutboundPolicy({ privateNetworks: true });
    }
    expect(requests.length).toBe(before + 1);
  });
});
