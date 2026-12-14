import { generateKeyPairSync } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hono } from 'hono';
import { importSPKI, jwtVerify } from 'jose';

/** Google, as the tests answer it: each call is caught here instead of the network. */
const google = vi.hoisted(() => ({
  answer: null as null | ((url: URL, init: RequestInit) => Response | Promise<Response>),
  asked: [] as { url: URL; init: RequestInit }[],
}));
vi.mock('../src/outbound.js', async (original) => ({
  ...(await original<typeof import('../src/outbound.js')>()),
  outboundFetch: vi.fn(async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    google.asked.push({ url, init });
    if (!google.answer) throw new TypeError('fetch failed');
    return google.answer(url, init);
  }),
}));

const { createApp } = await import('../src/app.js');
const { authenticate } = await import('../src/auth.js');
const { sourceAddress } = await import('../src/files/sources.js');
const { googleToken, serviceKey, sheetCsv, sheetExport, sheetLink } = await import('../src/files/google-sheets.js');
const { Workspace } = await import('../src/workspace.js');
const { buildWorld, PASSWORD } = await import('./helpers.js');
const { TestClient } = await import('./support/http.js');

/**
 * Google Sheets as a source of imported tables (DATA-7): a sheet's ordinary link is read as its tab's CSV file, and a
 * sheet shared with no one else is read with the team's Google service account, which a lead adds. Ana leads
 * demo/spain; Luis is a viewer there.
 */

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const EMAIL = 'importer@example-project.iam.gserviceaccount.com';
const KEY = JSON.stringify({ type: 'service_account', project_id: 'example-project', client_email: EMAIL, private_key: privateKey, token_uri: 'https://oauth2.googleapis.com/token' });
const SHEET_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';

let world: Awaited<ReturnType<typeof buildWorld>>;
let app: Hono;
const ana = new TestClient(() => app);
const luis = new TestClient(() => app);

beforeAll(async () => {
  world = await buildWorld();
  app = createApp(world.services, { host: '127.0.0.1', locale: 'en-US' }).app as unknown as Hono;
  await ana.req('POST', '/api/auth/login', { email: 'ana@demo.com', password: PASSWORD });
  await ana.req('POST', '/api/me/team', { team: 'demo/spain' });
  await luis.req('POST', '/api/auth/login', { email: 'luis@demo.com', password: PASSWORD });
  await luis.req('POST', '/api/me/team', { team: 'demo/spain' });
});

beforeEach(() => {
  google.asked.length = 0;
  google.answer = null;
});

afterAll(async () => {
  await world?.files.closeAll();
  await world?.db.close();
});

/** Google's token endpoint: checks the signed request with the account's public key, then gives a token. */
async function tokenAnswer(init: RequestInit, email = EMAIL): Promise<Response> {
  const assertion = new URLSearchParams(String(init.body)).get('assertion')!;
  const { payload } = await jwtVerify(assertion, await importSPKI(publicKey, 'RS256'), { issuer: email, audience: 'https://oauth2.googleapis.com/token' });
  expect(payload['scope']).toBe('https://www.googleapis.com/auth/spreadsheets.readonly');
  return Response.json({ access_token: 'ya29.token', expires_in: 3600, token_type: 'Bearer' });
}

const signIn = () => new Response('<!doctype html><html><body>Sign in</body></html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });

describe('the link of a Google sheet', () => {
  it('is read as the CSV file of its tab, for a sheet shared by link or published', () => {
    const at = (s: string) => sheetLink(new URL(s));
    expect(sheetExport(at(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit#gid=1234`)!).href).toBe(
      `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=1234`,
    );
    expect(sheetExport(at(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit?usp=sharing`)!).href).toBe(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv`);
    expect(at(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit?gid=9#gid=9`)).toEqual({ id: SHEET_ID, gid: '9', published: false });
    expect(sheetExport(at(`https://docs.google.com/spreadsheets/d/e/2PACX-${SHEET_ID}/pubhtml?gid=5&single=true`)!).href).toBe(
      `https://docs.google.com/spreadsheets/d/e/2PACX-${SHEET_ID}/pub?gid=5&single=true&output=csv`,
    );
    for (const other of ['https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit', 'https://docs.google.com/spreadsheets/d/short/edit', 'https://sheets.example.com/spreadsheets/d/' + SHEET_ID]) {
      expect(at(other)).toBeNull();
    }
    // As an address to import from: the tab in its fragment is kept, in the export's query.
    expect(sourceAddress(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit#gid=77`).href).toBe(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=77`);
  });

  it('writes rows as the import reads them: commas, decimal dots, quotes where needed', () => {
    expect(new TextDecoder().decode(sheetCsv([['Store', 'Note'], ['North', 'a, b'], [12.5, 'say "hi"'], [true, null]]))).toBe('Store,Note\r\nNorth,"a, b"\r\n12.5,"say ""hi"""\r\ntrue,\r\n');
  });
});

describe("a service account's key", () => {
  it('is the whole JSON file of a service account, whose token request goes only to Google', () => {
    expect(serviceKey(KEY)).toMatchObject({ email: EMAIL, tokenUri: 'https://oauth2.googleapis.com/token' });
    expect(() => serviceKey('not json')).toThrow(expect.objectContaining({ code: 'google.key_json' }));
    expect(() => serviceKey(JSON.stringify({ type: 'authorized_user', client_email: EMAIL, private_key: 'x' }))).toThrow(expect.objectContaining({ code: 'google.key_kind' }));
    expect(() => serviceKey(JSON.stringify({ ...JSON.parse(KEY), token_uri: 'https://evil.example.com/token' }))).toThrow(expect.objectContaining({ code: 'google.key_uri' }));
  });

  it('gets a token signed with its key, kept until it nearly ends', async () => {
    // Another account than the team's below, so its token is its own.
    const other = EMAIL.replace('example-project', 'other-project');
    google.answer = (url, init) => (url.href === 'https://oauth2.googleapis.com/token' ? tokenAnswer(init, other) : new Response(null, { status: 404 }));
    const key = serviceKey(KEY.replace(EMAIL, other));
    expect(await googleToken(key)).toBe('ya29.token');
    expect(await googleToken(key)).toBe('ya29.token');
    expect(google.asked).toHaveLength(1);
  });
});

describe('a team’s Google service account', () => {
  it('is added by a lead after Google gives a token for it, kept sealed, and shown by its email only', async () => {
    expect(await ana.req('GET', '/api/admin/teams/demo/spain/google')).toMatchObject({ status: 200, json: { account: null } });
    expect(await ana.req('PUT', '/api/admin/teams/demo/spain/google', { key: 'nope' })).toMatchObject({ status: 400, json: { code: 'google.key_json' } });
    google.answer = () => Response.json({ error: 'invalid_grant', error_description: 'Invalid JWT Signature.' }, { status: 400 });
    expect(await ana.req('PUT', '/api/admin/teams/demo/spain/google', { key: KEY })).toMatchObject({ status: 400, json: { code: 'google.refused' } });
    expect(await ana.req('GET', '/api/admin/teams/demo/spain/google')).toMatchObject({ json: { account: null } });

    google.answer = (url, init) => tokenAnswer(init);
    const set = await ana.req('PUT', '/api/admin/teams/demo/spain/google', { key: KEY });
    expect(set).toMatchObject({ status: 200, json: { account: { email: EMAIL, set_by: 'Ana' } } });
    expect(JSON.stringify((await ana.req('GET', '/api/admin/teams/demo/spain/google')).json)).not.toContain('PRIVATE KEY');
    const [row] = await world.db.query<{ key: string }>('SELECT key FROM team_google_accounts');
    expect(row!.key).not.toContain('PRIVATE KEY');
    const [logged] = await world.db.query<{ target: string; details: unknown }>("SELECT target, details FROM audit_log WHERE action = 'team.google_account'");
    expect(logged!.target).toBe(EMAIL);
    expect(JSON.stringify(logged!.details)).not.toContain('PRIVATE');
    // Only a lead of the team: to anyone else, there is no such page.
    expect((await luis.req('GET', '/api/admin/teams/demo/spain/google')).status).toBe(404);
    expect((await luis.req('DELETE', '/api/admin/teams/demo/spain/google')).status).toBe(404);
  });

  it('reads a sheet shared with no one but it, by the tab of its link; without one, says how to share it', async () => {
    await ana.req('DELETE', '/api/admin/teams/demo/spain/google');
    const link = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit#gid=77`;
    google.answer = (url) => (url.hostname === 'docs.google.com' ? signIn() : new Response(null, { status: 404 }));
    expect(await ana.req('POST', '/api/files/url', { url: link, table: 'targets', every_minutes: 60 })).toMatchObject({ status: 400, json: { code: 'file_source.sheet_private' } });

    google.answer = (url, init) => tokenAnswer(init);
    await ana.req('PUT', '/api/admin/teams/demo/spain/google', { key: KEY });
    google.asked.length = 0;
    google.answer = (url, init) => {
      if (url.hostname === 'docs.google.com') return signIn();
      if (url.hostname === 'oauth2.googleapis.com') return tokenAnswer(init);
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer ya29.token');
      if (url.pathname === `/v4/spreadsheets/${SHEET_ID}`) {
        return Response.json({ properties: { title: 'Targets 2026' }, sheets: [{ properties: { sheetId: 0, title: 'Notes' } }, { properties: { sheetId: 77, title: "Q1 'sales'" } }] });
      }
      if (url.pathname === `/v4/spreadsheets/${SHEET_ID}/values/${encodeURIComponent("'Q1 ''sales'''")}`) {
        expect(url.searchParams.get('valueRenderOption')).toBe('UNFORMATTED_VALUE');
        return Response.json({ values: [['Store', 'Target'], ['North', 1200.5], ['South', 900]] });
      }
      return new Response(null, { status: 404 });
    };
    const r = await ana.req('POST', '/api/files/url', { url: link, table: 'targets', every_minutes: 60 });
    expect(r).toMatchObject({ status: 200, json: { name: 'targets', file_name: "Targets 2026 - Q1 'sales'.csv", source: { host: 'docs.google.com' } } });
    const who = (await authenticate(world.db, world.tokens.anaSpain))!;
    const sum = await new Workspace(world.services, who).runQuery({ connection: 'files', sql: 'SELECT count(*), sum(target) FROM targets' });
    expect(sum.rows[0]).toEqual([2, 2100.5]);

    // A sheet not shared with the account: the error names the address to share it with.
    google.answer = (url, init) => (url.hostname === 'docs.google.com' ? signIn() : url.hostname === 'oauth2.googleapis.com' ? tokenAnswer(init) : new Response(null, { status: 403 }));
    expect(await ana.req('POST', '/api/files/url', { url: `https://docs.google.com/spreadsheets/d/${SHEET_ID}x/edit`, table: 'other', every_minutes: 60 })).toMatchObject({
      status: 400,
      json: { code: 'file_source.sheet_denied', params: { p1: EMAIL } },
    });
  });

  it('is not asked for a sheet shared by its link', async () => {
    google.answer = (url) =>
      url.hostname === 'docs.google.com'
        ? new Response('Store,Target\nEast,300\n', { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="Shared - Sheet1.csv"' } })
        : new Response(null, { status: 500 });
    expect(await ana.req('POST', '/api/files/url', { url: `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit?usp=sharing`, table: 'shared', every_minutes: 60 })).toMatchObject({ status: 200 });
    expect(google.asked.map((a) => a.url.hostname)).toEqual(['docs.google.com']);
  });

  it('goes when a lead removes it', async () => {
    expect(await ana.req('DELETE', '/api/admin/teams/demo/spain/google')).toMatchObject({ status: 200, json: { account: null } });
    expect(await world.db.query('SELECT 1 FROM team_google_accounts')).toHaveLength(0);
  });
});
