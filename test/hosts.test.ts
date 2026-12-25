import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { onlyHosts, onlyOrigins } from '../src/http/hosts.js';

const status = async (app: Hono, headers: Record<string, string>) => (await app.request('/x', { headers })).status;

describe('which host names and pages are answered', () => {
  it('only the names given, whatever the port and the case, and no other that ends or starts like one', async () => {
    const app = new Hono();
    app.use('*', onlyHosts(['bi.example.com']));
    app.get('/x', (c) => c.text('ok'));
    for (const host of ['bi.example.com', 'bi.example.com:4000', 'BI.example.com']) expect(await status(app, { host }), host).toBe(200);
    for (const host of ['example.com', 'evil.example', 'bi.example.com.evil.example', 'xbi.example.com', 'bi.example.com@evil.example', 'localhost', '']) {
      expect(await status(app, { host }), host).toBe(403);
    }
    const refused = await app.request('/x', { headers: { host: 'evil.example' } });
    expect(await refused.json()).toMatchObject({ jsonrpc: '2.0', error: { code: -32000 }, id: null });
  });

  it('without names, only this machine’s own', async () => {
    const app = new Hono();
    app.use('*', onlyHosts());
    app.get('/x', (c) => c.text('ok'));
    for (const host of ['localhost:4000', '127.0.0.1:4000', '[::1]:4000']) expect(await status(app, { host }), host).toBe(200);
    for (const host of ['evil.example', '127.0.0.1.evil.example', '192.168.1.5']) expect(await status(app, { host }), host).toBe(403);
  });

  it('a page of another site is refused by its Origin, and a client that sends none passes', async () => {
    const named = new Hono();
    named.use('*', onlyOrigins(['bi.example.com']));
    named.get('/x', (c) => c.text('ok'));
    expect(await status(named, {})).toBe(200);
    expect(await status(named, { origin: 'https://bi.example.com' })).toBe(200);
    for (const origin of ['https://evil.example', 'https://bi.example.com.evil.example', 'null', 'not an address']) expect(await status(named, { origin }), origin).toBe(403);

    const own = new Hono();
    own.use('*', onlyOrigins());
    own.get('/x', (c) => c.text('ok'));
    expect(await status(own, { origin: 'http://localhost:5173' })).toBe(200);
    expect(await status(own, { origin: 'https://evil.example' })).toBe(403);
  });
});
