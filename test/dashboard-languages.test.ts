import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import type { ModelCall } from '../src/ai/agent.js';
import { saveAiSettings } from '../src/ai/registry.js';
import { createApp } from '../src/app.js';
import { authenticate, type Principal } from '../src/auth.js';
import { Dashboards } from '../src/dashboards/service.js';
import { createShareLink } from '../src/shares.js';
import { Workspace } from '../src/workspace.js';
import { buildWorld, DATASET, PASSWORD, sampleDashboard, type World } from './helpers.js';
import { TestClient } from './support/http.js';
import { message } from './support/model.js';

/**
 * A dashboard in its reader's language: the texts of its page, translations
 * kept with it as part of the draft, the published page and its share links
 * in the reader's language, and the team's model translating what is missing.
 */

let world: World;
let app: Hono;
let ana: Principal;
const boards = () => new Dashboards(world.services, ana);
const requests: string[] = [];

/** Translates each numbered text into "text (es)"; one with a binding comes back without it. */
const translating: ModelCall = async (params) => {
  const asked = params.messages[0]?.content;
  const text = typeof asked === 'string' ? asked : '';
  requests.push(text);
  const translations = text.split('\n').flatMap((line) => {
    const m = /^(\d+)\. (?:\[item\] )?(.*?) {3}\(.*\)$/.exec(line);
    if (!m) return [];
    return [{ n: Number(m[1]), text: m[2]!.includes('{{') ? 'Del periodo' : `${m[2]} (es)` }];
  });
  return message([{ type: 'tool_use', id: 'toolu_1', name: 'submit_translations', input: { translations } }], 'tool_use', { model: params.model });
};

class Browser extends TestClient {
  constructor() {
    super(() => app);
  }
}

async function signIn(email: string) {
  const b = new Browser();
  expect((await b.req('POST', '/api/auth/login', { email, password: PASSWORD })).status).toBe(200);
  expect((await b.req('POST', '/api/me/team', { team: 'demo/spain' })).status).toBe(200);
  return b;
}

beforeAll(async () => {
  world = await buildWorld();
  app = createApp(world.services, { host: '127.0.0.1', locale: 'en-US', ai: { model: () => translating } }).app as unknown as Hono;
  ana = (await authenticate(world.db, world.tokens.anaSpain))!;
  await new Workspace(world.services, ana).saveDataset(DATASET);
  await boards().save({ name: 'sales', doc: sampleDashboard(), source: 'mcp' });
});

afterAll(async () => {
  await world?.db.close();
});

describe('the translations of a dashboard', () => {
  it('lists the texts people read, and saves translations as a new draft once checked', async () => {
    const t = await boards().texts('sales');
    expect(t).toMatchObject({ version: 1, language: 'en', language_set: false, translations: {} });
    expect(t.texts.map((p) => p.text)).toEqual(['Sales', 'Period', 'From {{filters.period.from|date}} to {{filters.period.to|date}}']);
    expect(t.languages).toEqual([
      { language: 'es', total: 3, translated: 0 },
      { language: 'pt', total: 3, translated: 0 },
      { language: 'fr', total: 3, translated: 0 },
    ]);

    const saved = await boards().setTexts('sales', { texts: { fr: { Sales: 'Ventes', Period: 'Période', 'Not on the page': 'Absent' } } }, 1, 'web');
    expect(saved).toMatchObject({ status: 'updated', version: 2, ignored: 1 });
    expect((await boards().get('sales', 'draft')).doc.texts).toEqual({ fr: { Sales: 'Ventes', Period: 'Période' } });
    // The history says the translations changed, and nothing else.
    expect((await boards().history('sales')).versions[0]!.changes).toEqual({ added: [], changed: [], removed: [], settings: false, texts: true });

    // A binding lost, the language it is written in, a draft saved since: nothing is saved.
    const lost = { fr: { 'From {{filters.period.from|date}} to {{filters.period.to|date}}': 'Du début à la fin' } };
    await expect(boards().setTexts('sales', { texts: lost }, 2, 'web')).rejects.toMatchObject({ code: 'dashboard.texts_invalid' });
    await expect(boards().setTexts('sales', { texts: { en: { Sales: 'Sales!' } } }, 2, 'web')).rejects.toMatchObject({ code: 'dashboard.texts_written' });
    await expect(boards().setTexts('sales', { texts: { fr: { Sales: 'Ventes!' } } }, 1, 'web')).rejects.toMatchObject({ code: 'dashboard.stale' });
    // An empty translation takes one out.
    expect(await boards().setTexts('sales', { texts: { fr: { Period: '' } } }, 2, 'web')).toMatchObject({ version: 3 });
    expect((await boards().get('sales', 'draft')).doc.texts).toEqual({ fr: { Sales: 'Ventes' } });
    await boards().setTexts('sales', { texts: { fr: { Period: 'Période' } } }, 3, 'web');
  });

  it('keeps them through saves that leave them out, dropping those of texts the page no longer has', async () => {
    const page = sampleDashboard();
    // The assistant saves the page whole, without its translations: they stay.
    expect(await boards().save({ name: 'sales', doc: page, source: 'ai', baseVersion: 4 })).toMatchObject({ status: 'unchanged', version: 4 });
    const relabelled = { ...page, filters: [{ ...page.filters[0]!, label: 'Dates' }] };
    expect(await boards().save({ name: 'sales', doc: relabelled, source: 'ai', baseVersion: 4 })).toMatchObject({ status: 'updated', version: 5 });
    expect((await boards().get('sales', 'draft')).doc.texts).toEqual({ fr: { Sales: 'Ventes' } });
    // Touching the page keeps them too.
    await boards().touch('sales', { op: 'width', block: 'Detail', width: 'full' }, 5, 'copy');
    expect((await boards().get('sales', 'draft')).doc.texts).toEqual({ fr: { Sales: 'Ventes' } });
    await boards().save({ name: 'sales', doc: page, source: 'web', baseVersion: 6 });
    await boards().setTexts('sales', { texts: { fr: { Period: 'Période' } } }, 7, 'web');
  });

  it('changes the language the page is written in, dropping translations into it', async () => {
    await boards().setTexts('sales', { texts: { es: { Sales: 'Ventas' } } }, 8, 'web');
    expect(await boards().setTexts('sales', { language: 'es' }, 9, 'web')).toMatchObject({ version: 10 });
    const t = await boards().texts('sales');
    expect(t).toMatchObject({ language: 'es', language_set: true, translations: { fr: { Sales: 'Ventes', Period: 'Période' } } });
    expect(t.languages.map((l) => l.language)).toEqual(['en', 'pt', 'fr']);
    expect(await boards().setTexts('sales', { language: null }, 10, 'web')).toMatchObject({ version: 11 });
    expect((await boards().get('sales', 'draft')).doc).not.toHaveProperty('language');
  });
});

describe('the page in the reader’s language', () => {
  let token: string;
  beforeAll(async () => {
    await boards().publish('sales', 'team', 11);
    const id = (await world.db.query<{ id: string }>("SELECT id FROM dashboards WHERE slug = 'sales'"))[0]!.id;
    token = (await createShareLink(world.db, ana, id, { expiresDays: 30 })).token;
  });

  it('shows the published version translated, the draft as written to its editors unless they preview it', async () => {
    const b = await signIn('ana@demo.com');
    const fr = await b.req('GET', '/api/dashboards/sales?lang=fr');
    expect(fr.status).toBe(200);
    expect(fr.json.doc.title).toBe('Ventes');
    expect(fr.json.doc.filters[0].label).toBe('Période');
    expect(fr.json.doc).not.toHaveProperty('texts');
    expect(fr.json.doc.html).toContain('<h2 class="title">Ventes</h2>');
    expect(fr.json.frame_html).toContain('class="title">Ventes</h2>');
    expect(fr.json.frame_html).toContain('label="Ventes"');
    expect(fr.json.language).toEqual({ written: 'en', translated: 'fr', available: ['fr'] });
    // A language it has no translations into, or none asked: as written.
    expect((await b.req('GET', '/api/dashboards/sales?lang=pt')).json.language).toEqual({ written: 'en', translated: null, available: ['fr'] });
    expect((await b.req('GET', '/api/dashboards/sales?lang=xx')).json.doc.title).toBe('Sales');
    expect((await b.req('GET', '/api/dashboards/sales')).json.doc.title).toBe('Sales');
    // What an editor touches on the draft is saved as written: it is shown so, unless previewed.
    expect((await b.req('GET', '/api/dashboards/sales?version=draft&lang=fr')).json.doc.title).toBe('Sales');
    expect((await b.req('GET', '/api/dashboards/sales?version=draft&lang=fr&preview=1')).json).toMatchObject({ doc: { title: 'Ventes' }, language: { translated: 'fr' } });

    const luis = await signIn('luis@demo.com');
    expect((await luis.req('GET', '/api/dashboards/sales?lang=fr')).json.doc.title).toBe('Ventes');
    // The texts and their translations are for editors.
    expect((await luis.req('GET', '/api/dashboards/sales/texts')).status).toBe(403);
    expect((await luis.req('PUT', '/api/dashboards/sales/texts', { texts: { fr: { Sales: 'Ventes !' } } })).status).toBe(403);
  });

  it('names a detail list and its columns in the reader’s language', async () => {
    const page = sampleDashboard();
    const doc = { ...page, drill: { orders: { dataset: DATASET.name, label: 'Orders', params: { from: '{{filters.period.from}}' }, inputs: [], headers: { campaign: 'Campaign' } } } };
    await boards().save({ name: 'detail', doc, source: 'web' });
    await boards().setTexts('detail', { texts: { fr: { Orders: 'Commandes', Campaign: 'Campagne' } } }, 1, 'web');
    await boards().publish('detail', 'team', 2);
    const b = await signIn('ana@demo.com');
    const fr = await b.req('GET', '/api/dashboards/detail/drill/orders?lang=fr');
    expect(fr.status).toBe(200);
    expect(fr.json.label).toBe('Commandes');
    expect(fr.json.columns.find((c: { name: string }) => c.name === 'campaign')).toMatchObject({ title: 'Campagne' });
    const asWritten = await b.req('GET', '/api/dashboards/detail/drill/orders');
    expect(asWritten.json.label).toBe('Orders');
    expect(asWritten.json.columns.find((c: { name: string }) => c.name === 'campaign')).toMatchObject({ title: 'Campaign' });
  });

  it('shows a share link in the reader’s language', async () => {
    const anyone = new Browser();
    const shared = await anyone.req('GET', `/api/shared/${token}?lang=fr`);
    expect(shared.status).toBe(200);
    expect(shared.json.doc.title).toBe('Ventes');
    expect(shared.json.frame_html).toContain('Ventes');
    expect(shared.json.language).toEqual({ written: 'en', translated: 'fr', available: ['fr'] });
    expect((await anyone.req('GET', `/api/shared/${token}`)).json.doc.title).toBe('Sales');
  });

  it('reads and changes the texts over HTTP', async () => {
    const b = await signIn('ana@demo.com');
    const texts = await b.req('GET', '/api/dashboards/sales/texts');
    expect(texts).toMatchObject({ status: 200, json: { version: 11, language: 'en' } });
    const put = await b.req('PUT', '/api/dashboards/sales/texts', { texts: { pt: { Sales: 'Vendas' }, xx: { Sales: 'No' } }, base_version: 11 });
    expect(put).toMatchObject({ status: 200, json: { version: 12, ignored: 0 } });
    expect((await b.req('PUT', '/api/dashboards/sales/texts', { language: 'klingon' })).json).toMatchObject({ code: 'dashboard.texts_language' });
    expect((await b.req('PUT', '/api/dashboards/sales/texts', { texts: { pt: null }, base_version: 12 })).json).toMatchObject({ version: 13 });
    expect((await boards().get('sales', 'draft')).doc.texts).toEqual({ fr: { Sales: 'Ventes', Period: 'Période' } });
  });
});

describe('translating with the team’s model', () => {
  it('translates what is missing, leaves out what would break the page, and counts what it cost', async () => {
    const b = await signIn('ana@demo.com');
    // Without a key for the assistant, it says so.
    expect((await b.req('POST', '/api/dashboards/sales/texts/translate', { language: 'es' })).json).toMatchObject({ code: 'ai.no_key' });
    await saveAiSettings(world.db, world.services.pool.box, { organizationId: ana.organizationId, userId: ana.userId, apiKey: 'sk-ant-test-0123456789abcdef', model: 'claude-opus-5-5' });

    const r = await b.req('POST', '/api/dashboards/sales/texts/translate', { language: 'es', base_version: 13 });
    expect(r).toMatchObject({ status: 200, json: { version: 14, translated: 2, skipped: 1 } });
    expect((await boards().get('sales', 'draft')).doc.texts?.es).toEqual({ Sales: 'Sales (es)', Period: 'Period (es)' });
    expect(requests.at(-1)).toContain('from English into Spanish');
    expect(requests.at(-1)).toContain('1. Sales   (title)');
    const [usage] = await world.db.query<{ purpose: string }>("SELECT purpose FROM ai_usage WHERE team_id = $1 ORDER BY created_at DESC LIMIT 1", [ana.teamId]);
    expect(usage?.purpose).toBe('build');

    // Only what is still missing is asked for next time; with all, everything again.
    await b.req('POST', '/api/dashboards/sales/texts/translate', { language: 'es' });
    expect(requests.at(-1)).not.toContain('Sales   (title)');
    expect(requests.at(-1)).toContain('From {{filters.period.from|date}}');
    // Into the language it is written in, or one the platform does not speak: no.
    expect((await b.req('POST', '/api/dashboards/sales/texts/translate', { language: 'en' })).json).toMatchObject({ code: 'dashboard.texts_written' });
    expect((await b.req('POST', '/api/dashboards/sales/texts/translate', { language: 'de' })).json).toMatchObject({ code: 'dashboard.texts_language' });
  });
});
