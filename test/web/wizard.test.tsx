import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Plan } from '../../web/src/api';
import { t } from '../../web/src/i18n';
import { en } from '../../web/src/locales/en';
import { CreateWizard } from '../../web/src/pages/CreateWizard';
import { setStorageUser, userKey } from '../../web/src/shell';
import { eventStream, Fail, fakeServer } from './fake-server';

/** The creation wizard: what it sends with each step, and what it makes of the assistant's turn. */

const plan: Plan = {
  title: 'Leads by campaign',
  summary: 'Leads and sales per campaign, with the previous period.',
  sources: [],
  measures: [{ name: 'Leads', definition: 'Contacts that filled the form' }],
  filters: [],
  blocks: [],
  not_found: [],
  assumptions: [],
  questions: [],
};

function setup(events: object[], conversation: string | null = null, more: Parameters<typeof fakeServer>[0] = {}) {
  const server = fakeServer({
    'GET /api/ai/status': () => ({ enabled: true, used_usd: 1, limit_usd: 10, default_limit: true }),
    'GET /api/create/options': () => ({ connections: [{ name: 'warehouse', kind: 'clickhouse', databases: ['sales'] }], datasets: 3, certified: 1, can_save_datasets: true, starters: [], shared_templates: [] }),
    'GET /api/dashboards': () => ({ dashboards: [] }),
    'POST /api/chat': () => ({ id: 'c9' }),
    'POST /api/chat/c9/messages': () => eventStream(events),
    ...more,
  });
  render(<CreateWizard conversation={conversation} theme="light" />);
  return server;
}

async function describeAndGo(text: string) {
  const user = userEvent.setup({ delay: null });
  await user.type(screen.getByRole('textbox', { name: t('wizard.describe.label') }), text);
  await user.click(screen.getByRole('button', { name: t('wizard.next.data') }));
}

/** Where the wizard of conversation c9 is kept for the person signed in. */
const kept = () => userKey('create-wizard', 'c9');

beforeEach(() => {
  setStorageUser('ana@demo.com');
  history.replaceState(null, '', '/new');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('CreateWizard', () => {
  it('plans at once with the only connection, and shows the plan with the notices of the turn', async () => {
    const server = setup([
      { type: 'turn', turn: 1, conversation: 'c9' },
      { type: 'notice', code: 'fallback', message: 'Another model answered this request after the first one declined it.' },
      { type: 'notice', code: 'brand_new', message: 'A notice from a newer server.' },
      { type: 'tool', id: 't1', name: 'run_query' },
      { type: 'tool_done', id: 't1', ok: true },
      { type: 'tool', id: 't2', name: 'submit_plan' },
      { type: 'plan', plan },
      { type: 'done', turn: 1 },
    ]);
    await describeAndGo('Leads and sales by campaign');
    await screen.findByText('Leads by campaign');
    expect(server.to('POST /api/chat')[0]!.body).toEqual({ mode: 'create' });
    expect(server.to('POST /api/chat/c9/messages')[0]!.body).toEqual({
      text: 'Leads and sales by campaign',
      context: { language: 'en', wizard: { phase: 'plan', start: 'describe', connection: 'warehouse' } },
    });
    // The conversation is in the address, so a reload comes back to it.
    expect(location.search).toBe('?chat=c9');
    expect(screen.getByText(en['chat.notice.fallback'])).toBeTruthy();
    expect(screen.getByText('A notice from a newer server.')).toBeTruthy();
    // The wizard remembers where it is in this browser tab.
    expect(JSON.parse(sessionStorage.getItem(kept())!)).toMatchObject({ step: 'data', plan: { title: 'Leads by campaign' } });
    // A correction goes with Enter, as in the chat; Shift+Enter is a new line.
    const user = userEvent.setup({ delay: null });
    await user.type(screen.getByRole('textbox', { name: t('wizard.correct.label') }), 'Only last month{Shift>}{Enter}{/Shift}by week{Enter}');
    await waitFor(() => expect(server.to('POST /api/chat/c9/messages')).toHaveLength(2));
    expect(server.to('POST /api/chat/c9/messages')[1]!.body).toMatchObject({ text: expect.stringContaining('Only last month\nby week') });
  });

  it('plans again when new proposals put another dashboard where the planned one was', async () => {
    const proposal = (title: string) => ({ title, pitch: `${title}, day by day.`, uses: ['sales_by_day'] });
    const answers = [
      [{ type: 'turn', turn: 1, conversation: 'c9' }, { type: 'proposals', proposals: [proposal('Sales pulse'), proposal('Stock watch')] }, { type: 'done', turn: 1 }],
      [{ type: 'turn', turn: 2, conversation: 'c9' }, { type: 'plan', plan: { ...plan, title: 'Plan of the sales pulse' } }, { type: 'done', turn: 2 }],
      [{ type: 'turn', turn: 3, conversation: 'c9' }, { type: 'proposals', proposals: [proposal('Returns'), proposal('Margins')] }, { type: 'done', turn: 3 }],
      [{ type: 'turn', turn: 4, conversation: 'c9' }, { type: 'plan', plan: { ...plan, title: 'Plan of the returns' } }, { type: 'done', turn: 4 }],
    ];
    const server = setup([]);
    let n = 0;
    server.routes['POST /api/chat/c9/messages'] = () => eventStream(answers[n++]!);
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('radio', { name: new RegExp(t('wizard.start.explore')) }));
    await user.click(screen.getByRole('button', { name: t('wizard.explore.go') }));
    await user.click(await screen.findByRole('radio', { name: /Sales pulse/ }));
    await user.click(screen.getByRole('button', { name: t('wizard.next.data') }));
    await screen.findByText('Plan of the sales pulse');
    await user.click(screen.getByRole('button', { name: t('wizard.back') }));
    await user.click(screen.getByRole('button', { name: t('wizard.explore.again') }));
    // Another dashboard, first in the list as the planned one was.
    await user.click(await screen.findByRole('radio', { name: /Returns/ }));
    await user.click(screen.getByRole('button', { name: t('wizard.next.data') }));
    await screen.findByText('Plan of the returns');
    expect(server.to('POST /api/chat/c9/messages')).toHaveLength(4);
    expect(screen.queryByText('Plan of the sales pulse')).toBeNull();
  });

  it('starts from a template another team shares, opened from the library', async () => {
    const server = fakeServer({
      'GET /api/ai/status': () => ({ enabled: true, used_usd: 1, limit_usd: 10, default_limit: true }),
      'GET /api/create/options': () => ({
        connections: [{ name: 'warehouse', kind: 'clickhouse', databases: ['sales'] }],
        datasets: 3,
        certified: 1,
        can_save_datasets: true,
        starters: [],
        shared_templates: [{ id: 'tpl-1', title: 'Sales by campaign', team: 'Spain' }],
      }),
      'GET /api/dashboards': () => ({ dashboards: [] }),
      'POST /api/chat': () => ({ id: 'c9' }),
      'POST /api/chat/c9/messages': () => eventStream([{ type: 'turn', turn: 1, conversation: 'c9' }, { type: 'done', turn: 1 }]),
    });
    render(<CreateWizard conversation={null} template="tpl-1" theme="light" />);
    const choice = await screen.findByRole('radio', { name: /Sales by campaign/ });
    await waitFor(() => expect(choice.getAttribute('aria-checked')).toBe('true'));
    expect(choice.textContent).toContain(t('wizard.template.from', { team: 'Spain' }));
    await userEvent.setup({ delay: null }).click(screen.getByRole('button', { name: t('wizard.next.data') }));
    await waitFor(() => expect(server.to('POST /api/chat/c9/messages')).toHaveLength(1));
    expect(server.to('POST /api/chat/c9/messages')[0]!.body).toEqual({
      text: t('wizard.msg.template', { name: 'Sales by campaign' }),
      context: { language: 'en', wizard: { phase: 'plan', start: 'template', connection: 'warehouse', template: { shared: 'tpl-1' } } },
    });
  });

  it('says why a turn failed, in the interface language, and offers to plan again', async () => {
    setup([
      { type: 'turn', turn: 1, conversation: 'c9' },
      { type: 'error', code: 'ai.rate_limited', message: 'The API is limiting requests for this key. Try again in a minute.' },
    ]);
    await describeAndGo('Leads and sales by campaign');
    await screen.findByText('The API is limiting requests for this key. Try again in a minute.');
    await waitFor(() => expect(screen.getByRole('button', { name: t('wizard.data.plan') })).toBeTruthy());
    expect(screen.queryByText('Leads by campaign')).toBeNull();
  });

  it('follows a plan again from where the connection broke, as the assistant’s panel does', async () => {
    const server = setup([], null, {
      'POST /api/chat/c9/messages': () => new Response('data: {"type":"turn","turn":1,"conversation":"c9"}\n\ndata: {"type":"tool","id":"t2","name":"submit_plan"}\n\n'),
      'GET /api/chat/c9/stream': () => eventStream([{ type: 'plan', plan }, { type: 'done', turn: 1 }]),
    });
    await describeAndGo('Leads and sales by campaign');
    await screen.findByText('Leads by campaign');
    expect(server.to('GET /api/chat/c9/stream')[0]!.query.get('after')).toBe('2');
    expect(screen.queryByText(en['chat.interrupted'])).toBeNull();
  });

  /** A wizard this tab left during a turn (a reload): stored as it was, and its conversation as the server has it. */
  function cameBack(at: object, conversation: (n: number) => object, stream?: () => unknown) {
    sessionStorage.setItem(kept(), JSON.stringify({ conv: 'c9', start: 'describe', text: 'Leads and sales by campaign', connection: 'warehouse', ...at }));
    history.replaceState(null, '', '/new?chat=c9');
    let n = 0;
    return setup([], 'c9', {
      'GET /api/chat/c9': () => ({ id: 'c9', title: 'New dashboard', mode: 'create', dashboard: null, ...conversation(n++) }),
      ...(stream ? { 'GET /api/chat/c9/stream': stream } : {}),
    });
  }
  const asked = { kind: 'user', turn: 1, text: 'Leads and sales by campaign' };

  it('follows a plan still being made when the page came back, instead of asking for another', async () => {
    const server = cameBack(
      { step: 'data', plan: null },
      (n) => (n === 0 ? { running: true, items: [asked] } : { running: false, items: [asked, { kind: 'plan', turn: 1, plan }] }),
      () => eventStream([{ type: 'turn', turn: 1, conversation: 'c9' }, { type: 'tool', id: 't2', name: 'submit_plan' }, { type: 'plan', plan }, { type: 'done', turn: 1 }]),
    );
    await screen.findByText('Leads by campaign');
    expect(server.to('GET /api/chat/c9/stream')[0]!.query.get('after')).toBe('0');
    expect(server.to('POST /api/chat/c9/messages')).toHaveLength(0);
    await waitFor(() => expect(JSON.parse(sessionStorage.getItem(kept())!)).toMatchObject({ step: 'data', plan: { title: 'Leads by campaign' } }));
  });

  it('waits for a turn another server process runs, and shows what it delivered', async () => {
    const server = cameBack(
      { step: 'data', plan: null },
      (n) => (n === 0 ? { running: true, items: [asked] } : { running: false, items: [asked, { kind: 'plan', turn: 1, plan }] }),
      () => new Fail(404, 'No answer is running here.', 'chat.no_run'),
    );
    await screen.findByText('Leads by campaign');
    expect(server.to('POST /api/chat/c9/messages')).toHaveLength(0);
  });

  it('follows a plan still being made in a conversation opened from a link, then shows it', async () => {
    history.replaceState(null, '', '/new?chat=c9');
    let n = 0;
    setup([], 'c9', {
      'GET /api/chat/c9': () => ({
        id: 'c9',
        title: 'New dashboard',
        mode: 'create',
        dashboard: null,
        ...(n++ < 2 ? { running: true, items: [asked] } : { running: false, items: [asked, { kind: 'plan', turn: 1, plan }] }),
      }),
      'GET /api/chat/c9/stream': () => eventStream([{ type: 'turn', turn: 1, conversation: 'c9' }, { type: 'plan', plan }, { type: 'done', turn: 1 }]),
    });
    await screen.findByText('Leads by campaign');
    await waitFor(() => expect(JSON.parse(sessionStorage.getItem(kept())!)).toMatchObject({ step: 'data', plan: { title: 'Leads by campaign' } }));
  });

  it('opens the draft a build saved while the page was away', async () => {
    const change = { kind: 'change', turn: 2, undoable: true, undone: false, dashboard: 'leads', title: 'Leads by campaign', from: 0, to: 1, blocks: { added: [], changed: [], removed: [], settings: true } };
    cameBack({ step: 'draft', plan, planFor: 'restored' }, () => ({ running: false, items: [asked, { kind: 'plan', turn: 1, plan }, change] }));
    await waitFor(() => expect(location.pathname).toBe('/d/leads'));
    expect(location.search).toBe('?version=draft&chat=c9');
    expect(sessionStorage.getItem(kept())).toBeNull();
  });

  it('keeps what it was doing for the person who did it: someone else signed in finds nothing of it', () => {
    sessionStorage.setItem(kept(), JSON.stringify({ conv: 'c9', step: 'data', text: 'Margins by supplier', plan }));
    setStorageUser('ana@demo.com');
    expect(sessionStorage.getItem(kept())).not.toBeNull();
    setStorageUser('luis@demo.com');
    expect(sessionStorage.getItem(userKey('create-wizard', 'c9'))).toBeNull();
    expect(Object.keys(sessionStorage).filter((k) => k.startsWith('create-wizard:'))).toEqual([]);
  });

  it('sends no description typed for another start with a dashboard it explored', async () => {
    const proposal = { title: 'Sales pulse', pitch: 'Sales, day by day.', uses: ['sales_by_day'] };
    const answers = [
      [{ type: 'turn', turn: 1, conversation: 'c9' }, { type: 'proposals', proposals: [proposal] }, { type: 'done', turn: 1 }],
      [{ type: 'turn', turn: 2, conversation: 'c9' }, { type: 'plan', plan }, { type: 'done', turn: 2 }],
    ];
    const server = setup([]);
    let n = 0;
    server.routes['POST /api/chat/c9/messages'] = () => eventStream(answers[n++]!);
    const user = userEvent.setup({ delay: null });
    await user.type(screen.getByRole('textbox', { name: t('wizard.describe.label') }), 'Private notes about margins');
    await user.click(screen.getByRole('radio', { name: new RegExp(t('wizard.start.explore')) }));
    await user.click(screen.getByRole('button', { name: t('wizard.explore.go') }));
    await user.click(await screen.findByRole('radio', { name: /Sales pulse/ }));
    await user.click(screen.getByRole('button', { name: t('wizard.next.data') }));
    await screen.findByText('Leads by campaign');
    expect(server.to('POST /api/chat/c9/messages')[1]!.body).toMatchObject({ text: 'Sales pulse. Sales, day by day.' });
  });

  it('plans nothing by itself once the month budget is spent', async () => {
    const server = setup([], null, { 'GET /api/ai/status': () => ({ enabled: true, used_usd: 10, limit_usd: 10, default_limit: true }) });
    await screen.findByText(en['chat.notice.limit']);
    await describeAndGo('Leads and sales by campaign');
    await screen.findByRole('heading', { name: t('wizard.data.question') });
    await new Promise((r) => setTimeout(r, 50));
    expect(server.to('POST /api/chat/c9/messages')).toHaveLength(0);
  });

  it('asks for the report again when it was not sent and the page was reloaded', async () => {
    const server = cameBack({ step: 'data', start: 'report', fileName: 'monthly.xlsx', fileKey: 'monthly.xlsx:10:1', fileSent: false, plan: null }, () => ({ running: false, items: [] }));
    await screen.findByRole('heading', { name: t('wizard.start.question') });
    expect(server.to('POST /api/chat/c9/messages')).toHaveLength(0);
  });

  it('counts a plan restored from a link for the choices it shows: another connection asks for a new one', async () => {
    history.replaceState(null, '', '/new?chat=c9');
    setup([], 'c9', {
      'GET /api/create/options': () => ({
        connections: [
          { name: 'warehouse', kind: 'clickhouse', databases: ['sales'] },
          { name: 'crm', kind: 'postgres', databases: ['crm'] },
        ],
        datasets: 3,
        certified: 1,
        can_save_datasets: true,
        starters: [],
        shared_templates: [],
      }),
      'GET /api/chat/c9': () => ({ id: 'c9', title: 'New dashboard', mode: 'create', dashboard: null, running: false, items: [asked, { kind: 'plan', turn: 1, plan }] }),
    });
    await screen.findByText('Leads by campaign');
    const next = () => screen.getByRole('button', { name: t('wizard.next.look') }) as HTMLButtonElement;
    await waitFor(() => expect(next().disabled).toBe(false));
    await userEvent.setup({ delay: null }).selectOptions(screen.getByRole('combobox', { name: t('wizard.data.connection') }), 'crm');
    expect(next().disabled).toBe(true);
  });

  it('takes away the page format a common layout set when another start is chosen', async () => {
    const server = setup([{ type: 'turn', turn: 1, conversation: 'c9' }, { type: 'plan', plan }, { type: 'done', turn: 1 }], null, {
      'GET /api/create/options': () => ({ connections: [{ name: 'warehouse', kind: 'clickhouse', databases: ['sales'] }], datasets: 3, certified: 1, can_save_datasets: true, starters: ['review'], shared_templates: [] }),
    });
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('radio', { name: new RegExp(t('wizard.start.template')) }));
    await user.click(await screen.findByRole('radio', { name: new RegExp(t('wizard.starter.review')) }));
    await user.click(screen.getByRole('button', { name: t('wizard.next.data') }));
    await screen.findByText('Leads by campaign');
    await waitFor(() => expect(JSON.parse(sessionStorage.getItem(kept())!).look).toEqual({ format: 'report' }));
    await user.click(screen.getByRole('button', { name: t('wizard.back') }));
    await user.click(screen.getByRole('radio', { name: new RegExp(t('wizard.start.describe')) }));
    await waitFor(() => expect(JSON.parse(sessionStorage.getItem(kept())!).look).toEqual({}));
    expect(server.to('POST /api/chat/c9/messages')).toHaveLength(1);
  });

  it('offers the templates plugins bring: chosen, the assistant rebuilds one; tried, its sample draft opens', async () => {
    const pack = {
      plugin: 'support-desk',
      plugin_title: 'Service templates',
      plugin_texts: { es: { title: 'Plantillas de servicio' } },
      id: 'support-desk',
      title: 'Support desk',
      description: 'Tickets created and solved.',
      good_for: 'A team that answers tickets.',
      sample: true,
      tables: ['sample_support_desk_tickets'],
      layout: [{ label: 'Summary', width: 'full', kind: 'figures' }],
    };
    const server = setup([{ type: 'turn', turn: 1, conversation: 'c9' }, { type: 'plan', plan }, { type: 'done', turn: 1 }], null, {
      'GET /api/templates': () => ({ team: [], shared: [], plugins: [pack] }),
      'POST /api/templates/plugins/support-desk/support-desk/try': () => ({
        name: 'sample-support-desk',
        title: 'Support desk',
        dashboard: { status: 'created', version: 1, error: null },
        datasets: [],
        components: [],
        images: { saved: 0, failed: 0 },
        page: null,
        tables: ['sample_support_desk_tickets'],
        shifted_days: 3,
      }),
    });
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('radio', { name: new RegExp(t('wizard.start.template')) }));
    const card = await screen.findByRole('radio', { name: /Tickets created and solved/ });
    expect(card.textContent).toContain(t('wizard.template.goodFor', { what: 'A team that answers tickets.' }));
    // The plugin is named when its name says more than the template's own (a pack named as it is not).
    expect(card.textContent).toContain(t('wizard.template.fromPlugin', { plugin: 'Service templates' }));
    await user.click(card);
    await user.click(screen.getByRole('button', { name: t('wizard.next.data') }));
    await screen.findByText('Leads by campaign');
    expect(server.to('POST /api/chat/c9/messages')[0]!.body).toEqual({
      text: t('wizard.msg.template', { name: 'Support desk' }),
      context: { language: 'en', wizard: { phase: 'plan', start: 'template', connection: 'warehouse', template: { plugin: 'support-desk', id: 'support-desk' } } },
    });
    // Back on the first step, trying it on its sample makes the draft and opens it.
    await user.click(screen.getByRole('button', { name: t('wizard.back') }));
    await user.click(await screen.findByRole('button', { name: t('wizard.template.try') }));
    await waitFor(() => expect(location.pathname).toBe('/d/sample-support-desk'));
    expect(server.to('POST /api/templates/plugins/support-desk/support-desk/try')).toHaveLength(1);
  });

  it('asks for a few words before going on', async () => {
    setup([]);
    const user = userEvent.setup({ delay: null });
    await user.type(screen.getByRole('textbox', { name: t('wizard.describe.label') }), 'Leads');
    expect((screen.getByRole('button', { name: t('wizard.next.data') }) as HTMLButtonElement).disabled).toBe(true);
  });
});
