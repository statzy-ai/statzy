import { afterEach, describe, expect, it } from 'vitest';
import { ENV_NAMES } from '../src/config.js';
import { serverEnv } from '../e2e/global-setup.js';

/** The end-to-end suite's server gets none of the developer's own settings for the platform. */

describe('the end-to-end server’s environment', () => {
  const before = { ...process.env };
  afterEach(() => {
    for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
    Object.assign(process.env, before);
  });

  it('leaves out every setting the platform reads, and keeps the rest of the shell', () => {
    for (const name of ENV_NAMES) process.env[name] = 'from-the-shell';
    process.env['PGPASSWORD'] = 'from-the-shell';
    process.env['E2E_UNRELATED'] = 'kept';
    const env = serverEnv('/tmp/data', 4321);
    // PDF_BROWSER=off or LOG_LEVEL in the shell would change what the tests see.
    expect(env['PDF_BROWSER']).toBeUndefined();
    expect(env['LOG_LEVEL']).toBeUndefined();
    expect(env['SERVER_PLUGINS']).toBeUndefined();
    expect(env['PGPASSWORD']).toBeUndefined();
    expect(Object.entries(env).filter(([, v]) => v === 'from-the-shell')).toEqual([]);
    // The suite's own.
    expect(env).toMatchObject({ DATA_DIR: '/tmp/data', PORT: '4321', HOST: '127.0.0.1', E2E_UNRELATED: 'kept' });
  });
});
