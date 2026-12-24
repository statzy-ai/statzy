import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findTeam, getConnection, type TeamRef } from '../src/admin.js';
import { checkConnection, createCheckedConnection, testConnection, updateCheckedConnection, type ConnectionServices } from '../src/connections.js';
import { ConnectorPool } from '../src/connectors/pool.js';
import type { Connector } from '../src/connectors/types.js';
import { buildWorld, type World } from './helpers.js';

/**
 * The rules of a team's connections, called directly as the administration
 * and the command line call them: where a stored password may go, which
 * databases a credential must reach, and what of a failure is said to whom.
 */

let world: World;
let services: ConnectionServices;
let spain: TeamRef;
/** Every credential the stand-in was opened with, and where. */
const tried: { url: string; username: string; password: string }[] = [];

beforeAll(async () => {
  world = await buildWorld();
  const box = world.services.pool.box;
  const pool = new ConnectorPool(
    {
      clickhouse: (settings, password) =>
        ({
          async listDatabases() {
            tried.push({ url: settings.url, username: settings.username, password });
            if (password === 'boom') throw new Error('<html><body>internal admin page secret=42</body></html>');
            return password === 'secret-spain' || password === 'typed' ? ['sales_es', 'hr'] : ['sales_co'];
          },
          async close() {},
        }) as unknown as Connector,
    },
    box,
  );
  services = { db: world.db, pool };
  spain = await findTeam(world.db, 'demo/spain');
});
afterAll(async () => {
  await world?.db.close();
});

const codeOf = (p: Promise<unknown>) => p.then(() => 'none', (err: { code?: string }) => err.code);

describe('a team’s connections', () => {
  it('sends a stored password only to the address, user and agent it was saved for', async () => {
    tried.length = 0;
    expect(await checkConnection(services, spain, { name: 'replica' })).toEqual({ databases: ['sales_es', 'hr'], powers: null });
    expect(tried).toEqual([{ url: 'http://ch.local:8123', username: 'reader_es', password: 'secret-spain' }]);

    // Another address, another user or an agent: the password must be typed again, and nothing is tried.
    tried.length = 0;
    expect(await codeOf(checkConnection(services, spain, { name: 'replica', url: 'http://other.local:8123' }))).toBe('connection.password_again');
    expect(await codeOf(checkConnection(services, spain, { name: 'replica', username: 'admin' }))).toBe('connection.password_again');
    expect(await codeOf(checkConnection(services, spain, { name: 'replica', agent: 'office' }))).toBe('agent.not_found');
    expect(tried).toEqual([]);

    expect(await checkConnection(services, spain, { name: 'replica', url: 'http://other.local:8123', password: 'typed' })).toEqual({ databases: ['sales_es', 'hr'], powers: null });
    expect(tried).toEqual([{ url: 'http://other.local:8123', username: 'reader_es', password: 'typed' }]);
    // Without a stored connection, the whole credential is needed.
    expect(await codeOf(checkConnection(services, spain, { url: 'http://ch.local:8123', username: 'reader_es' }))).toBe('connection.credential_required');
  });

  it('saves a connection only once its credential reaches every database chosen', async () => {
    const saved = async (name: string) => (await world.db.query('SELECT 1 FROM connections WHERE team_id = $1 AND name = $2', [spain.id, name])).length > 0;
    const base = { url: 'http://ch.local:8123', username: 'reader_es', password: 'secret-spain' };
    tried.length = 0;
    expect(await codeOf(createCheckedConnection(services, spain, { ...base, name: 'none_chosen' }))).toBe('connection.no_databases');
    // What costs nothing to check goes before the probe.
    expect(await codeOf(createCheckedConnection(services, spain, { ...base, name: 'Bad Name', databases: ['sales_es'] }))).toBe('connection.name_invalid');
    expect(await codeOf(createCheckedConnection(services, spain, { ...base, name: 'slow', databases: ['sales_es'], timeoutMs: 900_000 }))).toBe('number.range');
    expect(tried).toEqual([]);

    expect(await codeOf(createCheckedConnection(services, spain, { ...base, name: 'partial', databases: ['sales_es', 'sales_co'] }))).toBe('connection.missing_dbs');
    expect(await saved('partial')).toBe(false);

    expect(await createCheckedConnection(services, spain, { ...base, name: 'archive', databases: ['sales_es'] })).toEqual({ found: ['sales_es', 'hr'], extra: ['hr'], powers: null });
    expect(await saved('archive')).toBe(true);
    // The command line may save first and choose the databases after.
    expect(await createCheckedConnection(services, spain, { ...base, name: 'later' }, { operator: true })).toEqual({ found: ['sales_es', 'hr'], extra: [], powers: null });
    expect((await getConnection(world.db, spain, 'later')).databases).toEqual([]);
  });

  it('keeps what the other end answered from the administration, and gives it to an operator at the console', async () => {
    const failing = { url: 'http://ch.local:8123', username: 'reader_es', password: 'boom' };
    const asLead = await checkConnection(services, spain, failing).catch((err: Error & { code?: string }) => err);
    expect(asLead).toMatchObject({ code: 'connection.failed' });
    expect((asLead as Error).message).not.toContain('secret');
    const asOperator = await checkConnection(services, spain, failing, { operator: true }).catch((err: Error) => err);
    expect((asOperator as Error).message).toContain('secret=42');
  });

  it('changes and tests a stored connection against what its credential reaches', async () => {
    tried.length = 0;
    expect(await updateCheckedConnection(services, spain, 'archive', { databases: ['hr'] })).toEqual({ found: ['sales_es', 'hr'], extra: ['sales_es'], powers: null });
    expect(tried.map((t) => t.password)).toEqual(['secret-spain']);
    expect(await testConnection(services, spain, 'archive')).toEqual({ found: ['sales_es', 'hr'], missing: [], extra: ['sales_es'], powers: null });
    expect(await codeOf(updateCheckedConnection(services, spain, 'archive', { databases: [] }))).toBe('connection.no_databases');
    expect(await codeOf(updateCheckedConnection(services, spain, 'archive', { databases: ['sales_co'] }))).toBe('connection.missing_dbs');
    expect((await getConnection(world.db, spain, 'archive')).databases).toEqual(['hr']);
    // A new user with the stored password is refused before anything is sent.
    expect(await codeOf(updateCheckedConnection(services, spain, 'archive', { username: 'admin' }))).toBe('connection.password_again');
  });
});
