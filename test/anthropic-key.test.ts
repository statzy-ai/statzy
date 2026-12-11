import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkApiKey } from '../src/ai/providers/anthropic.js';
import { DEFAULT_MODEL } from '../src/ai/settings.js';

/** Checking an organization's key reads a model's description, which spends nothing: the API is answered here. */

const answer = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('checking a key', () => {
  it('reads the description of a model the platform offers, and takes an answer as a working key', async () => {
    const fetch = answer(200, { type: 'model', id: DEFAULT_MODEL, display_name: 'Claude', created_at: '2026-01-01T00:00:00Z' });
    vi.stubGlobal('fetch', fetch);
    expect(await checkApiKey('sk-ant-test', 'no-longer-offered')).toEqual({ ok: true });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    // A model it no longer offers is not what decides: the default is asked for.
    expect(String(url)).toMatch(new RegExp(`/v1/models/${DEFAULT_MODEL}$`));
    // With the organization's key, however the SDK sends it.
    expect([...new Headers(init.headers).values()].some((v) => v.includes('sk-ant-test'))).toBe(true);
  });

  it('tells a rejected key from an API it cannot reach and from anything else', async () => {
    vi.stubGlobal('fetch', answer(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }));
    expect(await checkApiKey('sk-ant-bad', DEFAULT_MODEL)).toEqual({ ok: false, reason: 'rejected', message: 'The API rejected this key.' });
    vi.stubGlobal('fetch', answer(403, { type: 'error', error: { type: 'permission_error', message: 'not allowed' } }));
    expect(await checkApiKey('sk-ant-bad', DEFAULT_MODEL)).toMatchObject({ ok: false, reason: 'rejected' });
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('fetch failed');
    }));
    expect(await checkApiKey('sk-ant-test', DEFAULT_MODEL)).toEqual({ ok: false, reason: 'unreachable', message: 'The API could not be reached from this server.' });
    vi.stubGlobal('fetch', answer(400, { type: 'error', error: { type: 'invalid_request_error', message: 'odd request' } }));
    expect(await checkApiKey('sk-ant-test', DEFAULT_MODEL)).toMatchObject({ ok: false, reason: 'other', message: expect.stringContaining('odd request') });
  });
});
