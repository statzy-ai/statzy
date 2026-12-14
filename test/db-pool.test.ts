import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The platform's own PostgreSQL through its pool (src/db.ts), with `pg` replaced by a pool whose connections the
 * test hands out: the wait for a connection is timed apart from the statement, a pool with none free in time is
 * logged with its state, and a connection goes back to the pool only when its statement ended well.
 */
const fake = vi.hoisted(() => ({
  connect: undefined as undefined | (() => Promise<unknown>),
  pool: undefined as undefined | { totalCount: number; idleCount: number; waitingCount: number },
}));

vi.mock('pg', async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  class Pool extends Emitter {
    totalCount = 0;
    idleCount = 0;
    waitingCount = 0;
    constructor() {
      super();
      fake.pool = this;
    }
    connect() {
      return fake.connect!();
    }
    async end() {}
  }
  return { default: { Pool } };
});

const { openDb, SLOW_STATEMENT_MS } = await import('../src/db.js');
const { log } = await import('../src/log.js');
const { metrics } = await import('../src/metrics.js');

/** A connection of the fake pool: it answers with `answer`, and records how it was given back. */
function connection(answer: () => Promise<{ rows: unknown[] }>) {
  const conn = Object.assign(new EventEmitter(), {
    queries: [] as string[],
    released: [] as (Error | undefined)[],
    query: (sql: string) => {
      conn.queries.push(sql);
      return answer();
    },
    release: (err?: Error) => {
      conn.released.push(err);
    },
  });
  return conn;
}

describe("the platform's PostgreSQL pool", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    fake.connect = undefined;
  });

  it('gives a connection back after a statement, and closes it after one that failed', async () => {
    const db = await openDb({ url: 'postgres://pool.test/db', migrate: false });
    const good = connection(async () => ({ rows: [{ n: 1 }] }));
    fake.connect = async () => good;
    expect(await db.query('SELECT 1 AS n')).toEqual([{ n: 1 }]);
    expect(good.released).toEqual([undefined]);

    const refused = Object.assign(new Error('duplicate key'), { code: '23505' });
    const bad = connection(async () => {
      throw refused;
    });
    fake.connect = async () => bad;
    await expect(db.exec('INSERT INTO t VALUES (1)')).rejects.toBe(refused);
    expect(bad.released).toEqual([refused]);
    // The pool no longer listens to a connection while it is out: its errors are caught until it goes back.
    expect(bad.listenerCount('error')).toBe(0);
    await db.close();
  });

  it('logs the wait for a connection apart from the statement when it was slow', async () => {
    const db = await openDb({ url: 'postgres://pool.test/db', migrate: false });
    const conn = connection(async () => ({ rows: [] }));
    fake.connect = () => new Promise((resolve) => setTimeout(() => resolve(conn), SLOW_STATEMENT_MS + 100));
    const before = metrics.dbWaitSeconds.render();
    const warn = vi.spyOn(log, 'warn');
    await db.query('UPDATE jobs SET state = $1', ['running']);
    expect(warn).toHaveBeenCalledTimes(1);
    const [scope, message, fields] = warn.mock.calls[0]!;
    expect([scope, message]).toEqual(['db', 'A statement of the platform took long']);
    expect((fields as { waited_ms: number }).waited_ms).toBeGreaterThanOrEqual(SLOW_STATEMENT_MS);
    expect((fields as { ms: number }).ms).toBeGreaterThanOrEqual((fields as { waited_ms: number }).waited_ms);
    expect(metrics.dbWaitSeconds.render()).not.toBe(before);
    await db.close();
  });

  it('logs the state of the pool when no connection comes in time, and the caller gets the error', async () => {
    const db = await openDb({ url: 'postgres://pool.test/db', migrate: false });
    Object.assign(fake.pool!, { totalCount: 10, idleCount: 0, waitingCount: 4 });
    fake.connect = async () => {
      throw new Error('timeout exceeded when trying to connect');
    };
    const warn = vi.spyOn(log, 'warn');
    await expect(db.query('SELECT 1')).rejects.toThrow('timeout exceeded when trying to connect');
    await expect(db.transaction(async () => undefined)).rejects.toThrow('timeout exceeded when trying to connect');
    const timedOut = warn.mock.calls.filter(([, message]) => message === 'No connection to the database in time');
    expect(timedOut).toHaveLength(2);
    expect(timedOut[0]![2]).toMatchObject({ open: 10, idle: 0, waiting: 4, size: 10, error: 'timeout exceeded when trying to connect' });
    await db.close();
  });
});
