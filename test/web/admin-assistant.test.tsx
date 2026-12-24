import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { OrganizationAi } from '../../web/src/api';
import { t } from '../../web/src/i18n';
import { AssistantSettings } from '../../web/src/pages/AdminAssistant';
import { ConfirmHost } from '../../web/src/ui';
import { Fail, fakeServer } from './fake-server';

/** The organization's assistant settings, and a Claude model the platform does not know. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const settings = (over: Partial<OrganizationAi> = {}): OrganizationAi => ({
  configured: true,
  key_hint: 'sk-…abcd',
  provider: 'anthropic',
  base_url: null,
  price_input: null,
  price_output: null,
  model: 'claude-old',
  team_monthly_limit_usd: 50,
  updated_at: '2026-12-01T10:00:00Z',
  models: [
    { id: 'claude-new', label: 'Claude New' },
    { id: 'claude-fast', label: 'Claude Fast' },
  ],
  teams: [{ team: 'demo/spain', name: 'Spain', used_usd: 3, limit_usd: null }],
  providers: [
    {
      id: 'p1',
      name: 'Anthropic',
      kind: 'anthropic',
      server: 'standard',
      base_url: null,
      key_hint: 'sk-…abcd',
      updated_at: '2026-12-01T10:00:00Z',
      models: [
        { id: 'm1', model: 'claude-old', label: '', name: 'claude-old', price_input: null, price_output: null, offered: false, priced: false, max_output_tokens: null, probe: null, probed_at: null },
      ],
    },
  ],
  roles: { build: 'm1', plan: 'm1', analysis: 'm1', scheduled: 'm1', vision: 'm1', explore: 'm1' },
  team_models: {},
  ...over,
});

/** The names the provider's key may use, asked for when a model is written. */
const CLAUDE_NAMES = {
  'GET /api/admin/orgs/demo/ai/providers/p1/claude-models': () => ({
    models: [
      { id: 'claude-new', label: 'Claude New' },
      { id: 'claude-newer', label: 'Claude Newer' },
    ],
  }),
};

function setup(first: OrganizationAi) {
  let current = first;
  const server = fakeServer({
    'GET /api/admin/orgs/demo/ai': () => current,
    'PUT /api/admin/orgs/demo/ai': (r) => {
      current = settings({ model: (r.body as { model: string }).model });
      return current;
    },
    ...CLAUDE_NAMES,
  });
  render(<AssistantSettings org="demo" />);
  return server;
}

const modelSelect = () => screen.getByRole('combobox', { name: t('ai.model') }) as HTMLSelectElement;

describe('AssistantSettings', () => {
  it('offers to read the settings again after a failed first read, and keeps them on screen when a later read fails', async () => {
    let fail = true;
    const server = fakeServer({
      'GET /api/admin/orgs/demo/ai': () => (fail ? new Fail(503, 'The server is busy.') : settings()),
      'PUT /api/admin/orgs/demo/ai': () => {
        fail = true;
        return settings({ model: 'claude-fast' });
      },
      ...CLAUDE_NAMES,
    });
    render(<AssistantSettings org="demo" />);
    const user = userEvent.setup({ delay: null });
    await screen.findByText('The server is busy.');
    fail = false;
    await user.click(screen.getByRole('button', { name: t('common.retry') }));
    await user.selectOptions(await screen.findByRole('combobox', { name: t('ai.model') }), 'claude-fast');
    await user.click(within(modelSelect().form!).getByRole('button', { name: t('common.save') }));
    await waitFor(() => expect(server.to('PUT /api/admin/orgs/demo/ai')).toHaveLength(1));
    // The read after saving fails: the settings stay, under a notice.
    expect(await screen.findByText(/could not be read again/)).toBeTruthy();
    expect(screen.getByRole('combobox', { name: t('ai.model') })).toBeTruthy();
  });

  it('takes a model it does not know as it is written, with the names the key may use, and optional prices', async () => {
    const server = setup(settings({ model: 'claude-new' }));
    const user = userEvent.setup({ delay: null });
    await waitFor(() => expect(modelSelect().value).toBe('claude-new'));
    // A model it knows: no name to write, no prices, and nothing asked of the API.
    expect(screen.queryByLabelText(t('ai.model.otherName'))).toBeNull();
    expect(screen.queryByLabelText(t('ai.priceInput'))).toBeNull();
    expect(server.to('GET /api/admin/orgs/demo/ai/providers/p1/claude-models')).toHaveLength(0);

    await user.selectOptions(modelSelect(), t('ai.model.other'));
    const name = screen.getByLabelText(t('ai.model.otherName')) as HTMLInputElement;
    expect(name.value).toBe('');
    expect(name.checkValidity()).toBe(false);
    // Suggested: the ones that are not in the list already.
    await waitFor(() => expect([...name.list!.options].map((o) => o.value)).toEqual(['claude-newer']));
    await user.type(name, 'claude-newer');
    expect((screen.getByLabelText(t('ai.priceInput')) as HTMLInputElement).required).toBe(false);
    const save = () => user.click(within(modelSelect().form!).getByRole('button', { name: t('common.save') }));
    await save();
    await screen.findByText(t('ai.saved'));
    expect(server.to('PUT /api/admin/orgs/demo/ai')[0]!.body).toEqual({ provider: 'anthropic', model: 'claude-newer', price_input: null, price_output: null, team_monthly_limit_usd: 50 });

    // Saved, it is still shown as written; emptied to write another, it stays a field.
    expect((screen.getByLabelText(t('ai.model.otherName')) as HTMLInputElement).value).toBe('claude-newer');
    await user.clear(screen.getByLabelText(t('ai.model.otherName')));
    await user.type(screen.getByLabelText(t('ai.model.otherName')), 'claude-newest');
    await user.type(screen.getByLabelText(t('ai.priceInput')), '3');
    await user.type(screen.getByLabelText(t('ai.priceOutput')), '12');
    await save();
    await waitFor(() => expect(server.to('PUT /api/admin/orgs/demo/ai')).toHaveLength(2));
    expect(server.to('PUT /api/admin/orgs/demo/ai')[1]!.body).toMatchObject({ model: 'claude-newest', price_input: 3, price_output: 12 });

    // Back to one of the list: its prices are the platform's.
    await user.selectOptions(modelSelect(), 'claude-fast');
    expect(screen.queryByLabelText(t('ai.priceInput'))).toBeNull();
    await save();
    await waitFor(() => expect(server.to('PUT /api/admin/orgs/demo/ai')).toHaveLength(3));
    expect(server.to('PUT /api/admin/orgs/demo/ai')[2]!.body).toEqual({ provider: 'anthropic', model: 'claude-fast', team_monthly_limit_usd: 50 });
  });

  it('switches to another provider: a known service fills the address, and the model and prices go with it', async () => {
    const server = setup(settings({ model: 'claude-new' }));
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('radio', { name: t('ai.provider.openai') }));
    // One line says what fits; the rest is behind the ⓘ.
    expect(screen.getByText(t('sec.ai.openai'))).toBeTruthy();
    expect(screen.queryByText(t('ai.provider.openaiIntro'))).toBeNull();
    // No Claude model list for another provider: its model is typed.
    expect(screen.queryByRole('combobox', { name: t('ai.model') })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Ollama' }));
    const address = screen.getByLabelText(t('ai.baseUrl')) as HTMLInputElement;
    expect(address.value).toBe('http://localhost:11434/v1');
    await user.type(screen.getByLabelText(t('ai.modelName')), 'llama3.3');
    // A local server takes no key: the field is there, not required.
    expect((screen.getByLabelText(new RegExp(`^${t('ai.keyOther')}`)) as HTMLInputElement).required).toBe(false);
    await user.type(screen.getByLabelText(t('ai.priceInput')), '0');
    await user.type(screen.getByLabelText(t('ai.priceOutput')), '0');
    // The settings form's own Save (each team's row has one too).
    await user.click(within(address.form!).getByRole('button', { name: t('common.save') }));
    await waitFor(() => expect(server.to('PUT /api/admin/orgs/demo/ai')).toHaveLength(1));
    expect(server.to('PUT /api/admin/orgs/demo/ai')[0]!.body).toEqual({
      provider: 'openai',
      model: 'llama3.3',
      base_url: 'http://localhost:11434/v1',
      price_input: 0,
      price_output: 0,
      team_monthly_limit_usd: 50,
    });
  });

  it('turns the assistant off only once the admin read all it deletes', async () => {
    const server = fakeServer({ ...CLAUDE_NAMES, 'GET /api/admin/orgs/demo/ai': () => settings(), 'DELETE /api/admin/orgs/demo/ai': () => ({ ok: true }) });
    render(<AssistantSettings org="demo" />);
    render(<ConfirmHost />);
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('button', { name: t('ai.turnOff') }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toContain(t('ai.confirmTurnOff'));
    expect(t('ai.confirmTurnOff')).toMatch(/every provider with its key, every model with its prices and tests/);
    await user.click(within(dialog).getByRole('button', { name: t('ai.turnOff') }));
    await waitFor(() => expect(server.to('DELETE /api/admin/orgs/demo/ai')).toHaveLength(1));
  });

  it('shows a model it does not know as written, without asking the admin to choose another', async () => {
    setup(settings());
    expect(((await screen.findByLabelText(t('ai.model.otherName'))) as HTMLInputElement).value).toBe('claude-old');
    expect(within(modelSelect()).getAllByRole('option').map((o) => o.textContent)).toEqual(['Claude New', 'Claude Fast', t('ai.model.other')]);
  });
});

describe('more models', () => {
  const claude = (id: string, model: string, name: string, offered = false) => ({
    id,
    model,
    label: '',
    name,
    price_input: null,
    price_output: null,
    offered,
    priced: true,
    max_output_tokens: null,
    probe: null,
    probed_at: null,
  });
  const two = (): Partial<OrganizationAi> => ({
    model: 'claude-new',
    teams: [{ team: 'spain', name: 'Spain', used_usd: 3, limit_usd: null }],
    providers: [
      {
        id: 'p1',
        name: 'Anthropic',
        kind: 'anthropic',
        server: 'standard',
        base_url: null,
        key_hint: 'sk-…abcd',
        updated_at: '2026-12-01T10:00:00Z',
        models: [claude('m1', 'claude-new', 'Claude New'), claude('m2', 'claude-fast', 'Claude Fast')],
      },
      {
        id: 'p2',
        name: 'Local',
        kind: 'openai',
        server: 'standard',
        base_url: 'http://localhost:11434/v1',
        key_hint: null,
        updated_at: '2026-12-01T10:00:00Z',
        models: [
          {
            id: 'm3',
            model: 'llama3.3',
            label: 'Local Llama',
            name: 'Local Llama',
            price_input: 0,
            price_output: 0,
            offered: true,
            priced: true,
            max_output_tokens: 8192,
            probe: [
              { check: 'text', ok: true, ms: 120 },
              { check: 'picture', ok: false, detail: 'This model does not read images.', ms: 80 },
            ],
            probed_at: '2026-12-09T10:00:00Z',
          },
        ],
      },
    ],
    roles: { build: 'm1', plan: 'm1', analysis: 'm1', scheduled: 'm1', vision: 'm1', explore: 'm1' },
  });

  function open(over: Partial<OrganizationAi>, routes: Parameters<typeof fakeServer>[0] = {}) {
    const current = settings(over);
    const server = fakeServer({ ...CLAUDE_NAMES, 'GET /api/admin/orgs/demo/ai': () => current, ...routes });
    render(<AssistantSettings org="demo" />);
    return server;
  }

  it('gives each task its model, offers a model to people, and narrows what a team may choose', async () => {
    const server = open(two(), {
      'PUT /api/admin/orgs/demo/ai/roles': () => settings(two()),
      'PUT /api/admin/orgs/demo/ai/delegation': () => settings(two()),
      'PATCH /api/admin/orgs/demo/ai/models/m2': () => settings(two()),
      'PUT /api/admin/orgs/demo/teams/spain/ai/models': () => settings(two()),
    });
    const user = userEvent.setup({ delay: null });
    const analysis = (await screen.findByRole('combobox', { name: t('ai.role.analysis') })) as HTMLSelectElement;
    expect(analysis.value).toBe('m1');
    await user.selectOptions(analysis, 'm3');
    await waitFor(() => expect(server.to('PUT /api/admin/orgs/demo/ai/roles')).toHaveLength(1));
    expect(server.to('PUT /api/admin/orgs/demo/ai/roles')[0]!.body).toEqual({ roles: { analysis: 'm3' } });
    // Saved at once, and it says so beside the task.
    expect(await screen.findByText(t('common.savedShort'))).toBeTruthy();
    // Helpers for side questions: a task of their own, and off until an admin turns them on.
    expect(screen.getByRole('combobox', { name: t('ai.role.explore') })).toBeTruthy();
    const helpers = screen.getByRole('switch', { name: t('ai.delegation.label') });
    expect(helpers.getAttribute('aria-checked')).toBe('false');
    await user.click(helpers);
    await waitFor(() => expect(server.to('PUT /api/admin/orgs/demo/ai/delegation')).toHaveLength(1));
    expect(server.to('PUT /api/admin/orgs/demo/ai/delegation')[0]!.body).toEqual({ on: true });

    await user.click(screen.getByRole('checkbox', { name: t('ai.models.offeredFor', { model: 'Claude Fast' }) }));
    await waitFor(() => expect(server.to('PATCH /api/admin/orgs/demo/ai/models/m2')).toHaveLength(1));
    expect(server.to('PATCH /api/admin/orgs/demo/ai/models/m2')[0]!.body).toEqual({ offered: true });

    // A model a task uses cannot be removed; the others can.
    const rows = screen.getAllByRole('row');
    const rowOf = (name: string) => rows.find((r) => within(r).queryByText(name))!;
    expect(within(rowOf('Claude New')).queryByRole('button', { name: t('common.remove') })).toBeNull();
    expect(within(rowOf('Claude Fast')).getByRole('button', { name: t('common.remove') })).toBeTruthy();

    // The only offered model of a team stays ticked: no list would let it choose every model.
    const only = screen.getByRole('checkbox', { name: t('ai.teamModels.for', { team: 'Spain', model: 'Local Llama' }) }) as HTMLInputElement;
    expect(only.checked).toBe(true);
    expect(only.disabled).toBe(true);
    expect(only.title).toBe(t('ai.teamModels.last'));
    await user.click(only);
    expect(server.to('PUT /api/admin/orgs/demo/teams/spain/ai/models')).toHaveLength(0);
  });

  it('narrows what a team may choose to the models left ticked, never to none', async () => {
    const data = two();
    data.providers![0]!.models[0]!.offered = true;
    let narrowed = false;
    const after = () => settings(narrowed ? { ...data, team_models: { spain: ['m1'] } } : data);
    const server = open(data, {
      'GET /api/admin/orgs/demo/ai': after,
      'PUT /api/admin/orgs/demo/teams/spain/ai/models': () => {
        narrowed = true;
        return after();
      },
    });
    const user = userEvent.setup({ delay: null });
    const box = (model: string) => screen.getByRole('checkbox', { name: t('ai.teamModels.for', { team: 'Spain', model }) }) as HTMLInputElement;
    await user.click(await screen.findByRole('checkbox', { name: t('ai.teamModels.for', { team: 'Spain', model: 'Local Llama' }) }));
    await waitFor(() => expect(server.to('PUT /api/admin/orgs/demo/teams/spain/ai/models')).toHaveLength(1));
    expect(server.to('PUT /api/admin/orgs/demo/teams/spain/ai/models')[0]!.body).toEqual({ models: ['m1'] });
    await waitFor(() => expect(box('Local Llama').checked).toBe(false));
    expect(box('Claude New')).toMatchObject({ checked: true, disabled: true });
    expect(box('Local Llama').disabled).toBe(false);
  });

  it('adds a model at a new provider: the provider first, with its key, then the model with its prices', async () => {
    const server = open(two(), {
      'POST /api/admin/orgs/demo/ai/providers': () => ({ ...settings(two()), id: 'p9' }),
      'POST /api/admin/orgs/demo/ai/providers/p9/models': () => ({ ...settings(two()), id: 'm9' }),
    });
    const user = userEvent.setup({ delay: null });
    // Claude's models are a list, without the ones the provider already has: with every one added, another is written.
    const which = (await screen.findByRole('combobox', { name: t('ai.models.newModel') })) as HTMLSelectElement;
    expect([...which.options].map((o) => o.textContent)).toEqual([t('ai.model.other')]);
    expect(screen.getByLabelText(t('ai.model.otherName'))).toBeTruthy();
    await user.selectOptions(screen.getByRole('combobox', { name: t('ai.models.addTo') }), '__new__');
    await user.type(screen.getByLabelText(t('ai.models.newUrl')), 'https://api.example.com/v1');
    await user.type(screen.getByLabelText(t('ai.models.newKey')), 'sk-example');
    await user.type(screen.getByLabelText(t('ai.models.newModel')), 'gpt-x');
    await user.type(screen.getByLabelText(t('ai.models.newPriceIn')), '1');
    await user.type(screen.getByLabelText(t('ai.models.newPriceOut')), '4');
    await user.click(screen.getByRole('button', { name: t('ai.models.addButton') }));
    await waitFor(() => expect(server.to('POST /api/admin/orgs/demo/ai/providers/p9/models')).toHaveLength(1));
    expect(server.to('POST /api/admin/orgs/demo/ai/providers')[0]!.body).toEqual({ kind: 'openai', base_url: 'https://api.example.com/v1', server: 'standard', api_key: 'sk-example' });
    expect(server.to('POST /api/admin/orgs/demo/ai/providers/p9/models')[0]!.body).toEqual({ model: 'gpt-x', price_input: 1, price_output: 4 });
  });

  it('keeps the provider made for a model that failed, and adds the model to it when tried again', async () => {
    let current = settings(two());
    let tries = 0;
    const server = fakeServer({
      ...CLAUDE_NAMES,
      'GET /api/admin/orgs/demo/ai': () => current,
      'POST /api/admin/orgs/demo/ai/providers': () => {
        const base = two();
        current = settings({
          ...base,
          providers: [...base.providers!, { id: 'p9', name: 'api.example.com', kind: 'openai', server: 'standard', base_url: 'https://api.example.com/v1', key_hint: null, updated_at: '2026-12-11T10:00:00Z', models: [] }],
        });
        return { ...current, id: 'p9' };
      },
      'POST /api/admin/orgs/demo/ai/providers/p9/models': () => (++tries === 1 ? new Fail(400, 'That model does not answer.', 'ai.bad_model') : { ...current, id: 'm9' }),
    });
    render(<AssistantSettings org="demo" />);
    const user = userEvent.setup({ delay: null });
    await user.selectOptions(await screen.findByRole('combobox', { name: t('ai.models.addTo') }), '__new__');
    await user.type(screen.getByLabelText(t('ai.models.newUrl')), 'https://api.example.com/v1');
    await user.type(screen.getByLabelText(t('ai.models.newModel')), 'gpt-x');
    await user.type(screen.getByLabelText(t('ai.models.newPriceIn')), '1');
    await user.type(screen.getByLabelText(t('ai.models.newPriceOut')), '4');
    await user.click(screen.getByRole('button', { name: t('ai.models.addButton') }));
    expect(await screen.findByText('That model does not answer.')).toBeTruthy();
    // The provider is chosen in the form now: trying again adds the model to it.
    expect((screen.getByRole('combobox', { name: t('ai.models.addTo') }) as HTMLSelectElement).value).toBe('p9');
    await user.click(screen.getByRole('button', { name: t('ai.models.addButton') }));
    await waitFor(() => expect(server.to('POST /api/admin/orgs/demo/ai/providers/p9/models')).toHaveLength(2));
    expect(server.to('POST /api/admin/orgs/demo/ai/providers')).toHaveLength(1);
  });

  it('changes a model’s name and prices, and a provider’s key, after they were added', async () => {
    const server = open(two(), {
      'PATCH /api/admin/orgs/demo/ai/models/m3': () => settings(two()),
      'PATCH /api/admin/orgs/demo/ai/providers/p2': () => settings(two()),
    });
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('button', { name: t('ai.models.editOf', { name: 'Local Llama' }) }));
    const model = screen.getByRole('form', { name: t('ai.models.editOf', { name: 'Local Llama' }) });
    await user.clear(within(model).getByLabelText(t('ai.edit.label')));
    await user.type(within(model).getByLabelText(t('ai.edit.label')), 'Llama');
    await user.clear(within(model).getByLabelText(t('ai.edit.priceIn')));
    await user.type(within(model).getByLabelText(t('ai.edit.priceIn')), '0.5');
    await user.click(within(model).getByRole('button', { name: t('common.save') }));
    await waitFor(() => expect(server.to('PATCH /api/admin/orgs/demo/ai/models/m3')).toHaveLength(1));
    expect(server.to('PATCH /api/admin/orgs/demo/ai/models/m3')[0]!.body).toEqual({ label: 'Llama', price_input: 0.5, price_output: 0, max_output_tokens: 8192 });
    await waitFor(() => expect(screen.queryByRole('form', { name: t('ai.models.editOf', { name: 'Local Llama' }) })).toBeNull());
    await user.click(screen.getByRole('button', { name: t('ai.models.editOf', { name: 'Local' }) }));
    const provider = screen.getByRole('form', { name: t('ai.models.editOf', { name: 'Local' }) });
    await user.type(within(provider).getByLabelText(t('ai.edit.key')), 'sk-new');
    await user.click(within(provider).getByRole('button', { name: t('common.save') }));
    await waitFor(() => expect(server.to('PATCH /api/admin/orgs/demo/ai/providers/p2')).toHaveLength(1));
    expect(server.to('PATCH /api/admin/orgs/demo/ai/providers/p2')[0]!.body).toEqual({ name: 'Local', base_url: 'http://localhost:11434/v1', api_key: 'sk-new' });
  });

  it("tests a model after saying what it costs, shows the last test, and changes a provider's kind of server", async () => {
    const server = open(two(), {
      'POST /api/admin/orgs/demo/ai/models/m2/test': () => settings(two()),
      'PATCH /api/admin/orgs/demo/ai/providers/p2': () => settings(two()),
    });
    render(<ConfirmHost />);
    const user = userEvent.setup({ delay: null });
    // The last test of the local model: one of two passed, and what failed says why.
    const summary = await screen.findByText(t('ai.probe.result', { ok: 1, n: 2 }));
    await user.click(summary);
    expect(screen.getByText('This model does not read images.', { exact: false })).toBeTruthy();
    expect(screen.getAllByText(t('ai.probe.never')).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: t('ai.probe.testModel', { model: 'Claude Fast' }) }));
    expect(screen.getByRole('alertdialog').textContent).toContain(t('ai.probe.confirm', { model: 'Claude Fast' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t('ai.probe.test') }));
    await waitFor(() => expect(server.to('POST /api/admin/orgs/demo/ai/models/m2/test')).toHaveLength(1));
    // Only an OpenAI-compatible provider has a kind of server.
    expect(screen.queryByRole('combobox', { name: t('ai.serverOf', { name: 'Anthropic' }) })).toBeNull();
    await user.selectOptions(screen.getByRole('combobox', { name: t('ai.serverOf', { name: 'Local' }) }), 'single-system');
    await waitFor(() => expect(server.to('PATCH /api/admin/orgs/demo/ai/providers/p2')).toHaveLength(1));
    expect(server.to('PATCH /api/admin/orgs/demo/ai/providers/p2')[0]!.body).toEqual({ server: 'single-system' });
  });
});
