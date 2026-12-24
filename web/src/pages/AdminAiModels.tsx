import { useState, type FormEvent, useId } from 'react';
import {
  admin,
  AI_ROLES,
  SERVER_KINDS,
  type AiModelView,
  type AiProvider,
  type AiProviderView,
  type AiRole,
  type OrganizationAi,
  type ProbeCheck,
  type ServerKind,
} from '../api';
import { t } from '../i18n';
import { confirmAction, ErrorText, formatDate, ListTable, SavedMark, SettingRow, SettingsSection, Switch, useAction, useSavedMark, type ListColumn } from '../ui';
import { Segmented } from '../choices';
import { ClaudeModel } from './ClaudeModel';

/** A model with the provider it runs at. */
type Listed = AiModelView & { provider: AiProviderView };

const NEW = '__new__';
const SERVERS = Object.keys(SERVER_KINDS) as ServerKind[];

/** A model's last test: how many checks passed, and each one when opened. */
function ProbeResult({ probe, at }: { probe: ProbeCheck[] | null; at: string | null }) {
  if (!probe || !at) return <span className="muted">{t('ai.probe.never')}</span>;
  const passed = probe.filter((c) => c.ok).length;
  return (
    <details className="probe">
      <summary className={passed === probe.length ? 'probe-ok' : 'probe-some'}>{t('ai.probe.result', { ok: passed, n: probe.length })}</summary>
      <ul>
        {probe.map((c) => (
          <li key={c.check} className={c.ok ? 'probe-ok' : 'probe-fail'}>
            {c.ok ? '✓' : '✗'} {t(`ai.probe.check.${c.check}`)}
            {!c.ok && c.detail && <span className="muted"> · {c.detail}</span>}
          </li>
        ))}
      </ul>
      <p className="muted small">{formatDate(at)}</p>
    </details>
  );
}

/** Changes a model added: the name people see; its prices, unless the platform knows them; and, at a provider of the organization's own, its most output tokens. */
function EditModel({ org, m, onDone, onCancel }: { org: string; m: Listed; onDone: () => Promise<unknown>; onCancel: () => void }) {
  const uid = useId();
  const action = useAction();
  const claude = m.provider.kind === 'anthropic';
  /** The platform has no price for it: the organization gives it, or may, for a Claude model. */
  const ownPrices = !claude || !m.priced || m.price_input !== null;
  const [label, setLabel] = useState(m.label);
  const [priceIn, setPriceIn] = useState(m.price_input === null ? '' : String(m.price_input));
  const [priceOut, setPriceOut] = useState(m.price_output === null ? '' : String(m.price_output));
  const [maxOutput, setMaxOutput] = useState(m.max_output_tokens === null ? '' : String(m.max_output_tokens));
  const number = (v: string) => (v.trim() === '' ? null : Number(v));
  const save = (e: FormEvent) => {
    e.preventDefault();
    void action.run(async () => {
      await admin.updateAiModel(org, m.id, {
        label: label.trim(),
        ...(ownPrices ? { price_input: number(priceIn), price_output: number(priceOut) } : {}),
        ...(claude ? {} : { max_output_tokens: number(maxOutput) }),
      });
      await onDone();
    });
  };
  return (
    <form className="stack-tight" onSubmit={save} aria-label={t('ai.models.editOf', { name: m.name })}>
      <div className="row">
        <label className="field" htmlFor={`${uid}-label`}>
          <span>{t('ai.edit.label')}</span>
          <input id={`${uid}-label`} className="set-input" maxLength={80} placeholder={m.model} value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        {ownPrices && (
          <>
            <label className="field" htmlFor={`${uid}-in`}>
              <span>{t('ai.edit.priceIn')}</span>
              <input id={`${uid}-in`} className="set-input narrow" type="number" min={0} step="any" required={!claude} value={priceIn} onChange={(e) => setPriceIn(e.target.value)} />
            </label>
            <label className="field" htmlFor={`${uid}-out`}>
              <span>{t('ai.edit.priceOut')}</span>
              <input id={`${uid}-out`} className="set-input narrow" type="number" min={0} step="any" required={!claude} value={priceOut} onChange={(e) => setPriceOut(e.target.value)} />
            </label>
          </>
        )}
        {!claude && (
          <label className="field" htmlFor={`${uid}-max`}>
            <span>{t('ai.models.maxOutput')}</span>
            <input id={`${uid}-max`} className="set-input narrow" type="number" min={256} step={1} value={maxOutput} onChange={(e) => setMaxOutput(e.target.value)} />
          </label>
        )}
      </div>
      <div className="row">
        <button type="submit" className="btn btn-small btn-primary" disabled={action.busy}>
          {t('common.save')}
        </button>
        <button type="button" className="btn btn-small btn-ghost" onClick={onCancel} disabled={action.busy}>
          {t('common.cancel')}
        </button>
      </div>
      <ErrorText>{action.error}</ErrorText>
    </form>
  );
}

/** Changes a provider: its name, its address (one of the organization's own) and its key, which only a new one replaces. */
function EditProvider({ org, p, onDone, onCancel }: { org: string; p: AiProviderView; onDone: () => Promise<unknown>; onCancel: () => void }) {
  const uid = useId();
  const action = useAction();
  const [name, setName] = useState(p.name);
  const [baseUrl, setBaseUrl] = useState(p.base_url ?? '');
  const [key, setKey] = useState('');
  const save = (e: FormEvent) => {
    e.preventDefault();
    void action.run(async () => {
      await admin.updateAiProvider(org, p.id, {
        name: name.trim(),
        ...(p.kind === 'openai' ? { base_url: baseUrl.trim() } : {}),
        ...(key.trim() ? { api_key: key.trim() } : {}),
      });
      await onDone();
    });
  };
  return (
    <form className="stack-tight" onSubmit={save} aria-label={t('ai.models.editOf', { name: p.name })}>
      <div className="row">
        <label className="field" htmlFor={`${uid}-name`}>
          <span>{t('ai.edit.providerName')}</span>
          <input id={`${uid}-name`} className="set-input" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {p.kind === 'openai' && (
          <label className="field" htmlFor={`${uid}-url`}>
            <span>{t('ai.models.newUrl')}</span>
            <input id={`${uid}-url`} className="set-input" type="url" required spellCheck={false} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
          </label>
        )}
        <label className="field" htmlFor={`${uid}-key`}>
          <span>{t('ai.edit.key')}</span>
          <input id={`${uid}-key`} className="set-input" type="password" autoComplete="off" spellCheck={false} placeholder={p.key_hint ?? ''} value={key} onChange={(e) => setKey(e.target.value)} />
        </label>
      </div>
      <div className="row">
        <button type="submit" className="btn btn-small btn-primary" disabled={action.busy}>
          {t('common.save')}
        </button>
        <button type="button" className="btn btn-small btn-ghost" onClick={onCancel} disabled={action.busy}>
          {t('common.cancel')}
        </button>
      </div>
      <ErrorText>{action.error}</ErrorText>
    </form>
  );
}

/**
 * More models than the main one, from the same provider or others, and which
 * model does each task: building, planning, analysis, scheduled questions,
 * reading a picture and the helpers' side questions (whose switch is here too). Models the organization offers may be chosen by people
 * for a conversation, by every team or only by those whose list names them.
 */
export function AiModelsSettings({ org, data, reload }: { org: string; data: OrganizationAi; reload: () => Promise<unknown> }) {
  const uid = useId();
  const action = useAction();
  /** The model or provider being changed, under its row: one at a time. */
  const [editing, setEditing] = useState<string | null>(null);
  const edited = async () => {
    setEditing(null);
    await reload();
  };
  const models: Listed[] = data.providers.flatMap((provider) => provider.models.map((m) => ({ ...m, provider })));
  const inUse = new Set(Object.values(data.roles));
  const offered = models.filter((m) => m.offered);

  const saved = useSavedMark();
  /** Saves at once; `mark` is the setting that then says "Saved". */
  const run = (task: () => Promise<unknown>, mark?: string) => void action.run(async () => {
    await task();
    await reload();
    if (mark) saved.mark(mark);
  });

  const remove = async (m: Listed) => {
    if (!(await confirmAction(t('ai.models.confirmRemove', { model: m.name }), { danger: true, confirm: t('common.remove') }))) return;
    run(() => admin.removeAiModel(org, m.id));
  };

  const removeProvider = async (p: AiProviderView) => {
    if (!(await confirmAction(t('ai.models.confirmRemoveProvider', { name: p.name }), { danger: true, confirm: t('common.remove') }))) return;
    run(() => admin.removeAiProvider(org, p.id));
  };

  const test = async (m: Listed) => {
    if (!(await confirmAction(t('ai.probe.confirm', { model: m.name }), { confirm: t('ai.probe.test') }))) return;
    run(() => admin.testAiModel(org, m.id));
  };

  const price = (m: Listed) =>
    m.provider.kind === 'anthropic'
      ? t('ai.models.platformPrice')
      : t('ai.models.priceValue', { input: String(m.price_input ?? '–'), output: String(m.price_output ?? '–') });

  return (
    <>
      <SettingsSection wide title={t('ai.models.title')} description={t('ai.models.desc')}>
        <ListTable
          label={t('ai.models.title')}
          rows={models}
          rowKey={(m) => m.id}
          detail={(m) => (editing === m.id ? <EditModel org={org} m={m} onDone={edited} onCancel={() => setEditing(null)} /> : null)}
          columns={[
            {
              key: 'model',
              title: t('ai.models.model'),
              kind: 'name',
              width: 'minmax(0, 1.4fr)',
              cell: (m) => (
                <span>
                  {m.name}
                  {m.name !== m.model && <span className="muted"> · {m.model}</span>}
                </span>
              ),
            },
            { key: 'provider', title: t('ai.models.provider'), kind: 'text', cell: (m) => m.provider.name },
            { key: 'price', title: t('ai.models.price'), kind: 'text', cell: (m) => price(m) },
            {
              key: 'offered',
              title: t('ai.models.offered'),
              kind: 'text',
              width: 'max-content',
              cell: (m) => (
                <>
                  <input
                    type="checkbox"
                    aria-label={t('ai.models.offeredFor', { model: m.name })}
                    checked={m.offered}
                    disabled={action.busy}
                    onChange={(e) => run(() => admin.updateAiModel(org, m.id, { offered: e.target.checked }), `offered:${m.id}`)}
                  />
                  <SavedMark show={saved.saved === `offered:${m.id}`} />
                </>
              ),
            },
            { key: 'probe', title: t('ai.probe.last'), kind: 'text', cell: (m) => <ProbeResult probe={m.probe} at={m.probed_at} /> },
            {
              key: 'actions',
              title: t('common.actions'),
              kind: 'controls',
              width: 'max-content',
              quietTitle: true,
              cell: (m) => (
                <>
                  <button type="button" className="btn btn-small" disabled={action.busy} onClick={() => void test(m)} aria-label={t('ai.probe.testModel', { model: m.name })}>
                    {t('ai.probe.test')}
                  </button>
                  <button type="button" className="btn btn-small btn-ghost" aria-expanded={editing === m.id} onClick={() => setEditing(editing === m.id ? null : m.id)} aria-label={t('ai.models.editOf', { name: m.name })}>
                    {t('ai.models.edit')}
                  </button>
                  {!inUse.has(m.id) && (
                    <button type="button" className="btn btn-small btn-ghost btn-danger-quiet" disabled={action.busy} onClick={() => void remove(m)}>
                      {t('common.remove')}
                    </button>
                  )}
                </>
              ),
            },
          ]}
        />
        <ListTable
          label={t('ai.providers.caption')}
          rows={data.providers}
          rowKey={(p) => p.id}
          detail={(p) => (editing === `provider:${p.id}` ? <EditProvider org={org} p={p} onDone={edited} onCancel={() => setEditing(null)} /> : null)}
          columns={[
            {
              key: 'provider',
              title: t('ai.models.provider'),
              kind: 'name',
              cell: (p) => (
                <span>
                  {p.name}
                  {p.key_hint && <span className="muted"> · {p.key_hint}</span>}
                </span>
              ),
            },
            { key: 'address', title: t('ai.providers.address'), kind: 'text', width: 'minmax(0, 1.4fr)', cell: (p) => (p.kind === 'anthropic' ? t('ai.provider.anthropic') : p.base_url) },
            {
              key: 'server',
              title: t('ai.server'),
              kind: 'text',
              // Only an OpenAI-compatible server has a kind to choose: Anthropic's cell stays empty (and unlabeled where rows stack).
              cell: (p) =>
                p.kind === 'openai' ? (
                  <>
                    <select
                      aria-label={t('ai.serverOf', { name: p.name })}
                      value={p.server}
                      disabled={action.busy}
                      onChange={(e) => run(() => admin.updateAiProvider(org, p.id, { server: e.target.value as ServerKind }), `server:${p.id}`)}
                    >
                      {SERVERS.map((k) => (
                        <option key={k} value={k}>
                          {t(`ai.server.${k}`)}
                        </option>
                      ))}
                    </select>
                    <SavedMark show={saved.saved === `server:${p.id}`} />
                  </>
                ) : null,
            },
            {
              key: 'actions',
              title: t('common.actions'),
              kind: 'controls',
              width: 'max-content',
              quietTitle: true,
              cell: (p) => (
                <>
                  <button
                    type="button"
                    className="btn btn-small btn-ghost"
                    aria-expanded={editing === `provider:${p.id}`}
                    onClick={() => setEditing(editing === `provider:${p.id}` ? null : `provider:${p.id}`)}
                    aria-label={t('ai.models.editOf', { name: p.name })}
                  >
                    {t('ai.models.edit')}
                  </button>
                  {!p.models.some((m) => inUse.has(m.id)) && (
                    <button type="button" className="btn btn-small btn-ghost btn-danger-quiet" disabled={action.busy} onClick={() => void removeProvider(p)}>
                      {t('ai.models.removeProvider', { name: p.name })}
                    </button>
                  )}
                </>
              ),
            },
          ]}
        />
        <AddModel org={org} data={data} onAdded={reload} />
        <div className="set-row">
          <ErrorText>{action.error}</ErrorText>
        </div>
      </SettingsSection>

      <SettingsSection title={t('ai.roles.title')} description={t('ai.roles.desc')}>
        {AI_ROLES.map((role) => (
          <SettingRow
            key={role}
            id={`${uid}-ai-role-${role}`}
            label={t(`ai.role.${role}`)}
            control={
              <>
              <SavedMark show={saved.saved === `role:${role}`} />
              <select
                id={`${uid}-ai-role-${role}`}
                value={data.roles[role] ?? ''}
                disabled={action.busy}
                onChange={(e) => run(() => admin.setAiRoles(org, { [role]: e.target.value } as Partial<Record<AiRole, string>>), `role:${role}`)}
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} · {m.provider.name}
                  </option>
                ))}
              </select>
              </>
            }
          />
        ))}
        {/* Off until an organization turns it on: an evaluation with helpers and one without show whether they help. */}
        <SettingRow
          id={`${uid}-ai-delegation`}
          label={t('ai.delegation.label')}
          description={t('ai.delegation.desc', { task: t('ai.role.explore') })}
          control={
            <>
            <SavedMark show={saved.saved === 'delegation'} />
            <Switch
              id={`${uid}-ai-delegation`}
              checked={data.delegation ?? false}
              disabled={action.busy}
              describedBy={`${uid}-ai-delegation-desc`}
              onChange={(on) => run(() => admin.setAiDelegation(org, on), 'delegation')}
            />
            </>
          }
        />
      </SettingsSection>

      {offered.length > 0 && (
        <SettingsSection wide title={t('ai.teamModels.title')} description={t('ai.teamModels.desc')}>
          <ListTable
            label={t('ai.teamModels.title')}
            rows={data.teams}
            rowKey={(team) => team.team}
            columns={[
              {
                key: 'team',
                title: t('ai.team'),
                kind: 'name',
                cell: (team) => (
                  <span>
                    {team.name} <SavedMark show={saved.saved === `team:${team.team}`} />
                  </span>
                ),
              },
              ...offered.map(
                (m): ListColumn<(typeof data.teams)[number]> => ({
                  key: m.id,
                  title: m.name,
                  kind: 'text',
                  cell: (team) => {
                    const list = data.team_models[team.team] ?? [];
                    // No list: every offered model.
                    const allowed = (id: string) => list.length === 0 || list.includes(id);
                    // The server reads no list as every model: the last one ticked stays, or unticking it would allow them all.
                    const last = allowed(m.id) && offered.filter((o) => allowed(o.id)).length === 1;
                    return (
                      <input
                        type="checkbox"
                        aria-label={t('ai.teamModels.for', { team: team.name, model: m.name })}
                        checked={allowed(m.id)}
                        disabled={action.busy || last}
                        title={last ? t('ai.teamModels.last') : undefined}
                        onChange={(e) => {
                          const next = offered.filter((o) => (o.id === m.id ? e.target.checked : allowed(o.id))).map((o) => o.id);
                          // Every offered model ticked is the same as no list.
                          run(() => admin.setTeamAiModels(org, team.team, next.length === offered.length ? [] : next), `team:${team.team}`);
                        }}
                      />
                    );
                  },
                }),
              ),
            ]}
          />
        </SettingsSection>
      )}
    </>
  );
}

/** Adds a model to a provider the organization has, or to a new one with its own key. */
function AddModel({ org, data, onAdded }: { org: string; data: OrganizationAi; onAdded: () => Promise<unknown> }) {
  const uid = useId();
  const action = useAction();
  const [providerId, setProviderId] = useState(data.providers[0]?.id ?? NEW);
  const [kind, setKind] = useState<AiProvider>('openai');
  const [baseUrl, setBaseUrl] = useState('');
  const [key, setKey] = useState('');
  const [model, setModel] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [priceIn, setPriceIn] = useState('');
  const [priceOut, setPriceOut] = useState('');
  const [server, setServer] = useState<ServerKind>('standard');
  const [maxOutput, setMaxOutput] = useState('');
  const fresh = providerId === NEW || !data.providers.some((p) => p.id === providerId);
  const providerKind: AiProvider = fresh ? kind : data.providers.find((p) => p.id === providerId)!.kind;
  const claude = providerKind === 'anthropic';
  const had = new Set(data.providers.find((p) => p.id === providerId)?.models.map((m) => m.model) ?? []);
  const claudeChoices = data.models.filter((m) => !had.has(m.id));
  // Until one is chosen, the first Claude model it does not have yet; one being written may be empty.
  const modelValue = model ?? (claude ? (claudeChoices[0]?.id ?? '') : '');
  /** A Claude model the platform does not know: it may have no price. */
  const written = claude && !claudeChoices.some((m) => m.id === modelValue);

  const add = (e: FormEvent) => {
    e.preventDefault();
    void action.run(async () => {
      let target = providerId;
      if (fresh) {
        target = (
          await admin.addAiProvider(org, {
            kind,
            ...(kind === 'openai' ? { base_url: baseUrl.trim(), server } : {}),
            ...(key.trim() ? { api_key: key.trim() } : {}),
          })
        ).id;
        // The provider is there now, whatever happens to its first model: chosen, and in the lists, so trying
        // again adds the model to it instead of making a second one.
        setProviderId(target);
        setKey('');
        await onAdded();
      }
      await admin.addAiModel(org, target, {
        model: modelValue.trim(),
        ...(label.trim() ? { label: label.trim() } : {}),
        ...(claude && !written
          ? {}
          : {
              price_input: priceIn.trim() === '' ? null : Number(priceIn),
              price_output: priceOut.trim() === '' ? null : Number(priceOut),
            }),
        ...(!claude && maxOutput.trim() ? { max_output_tokens: Number(maxOutput) } : {}),
      });
      setProviderId(target);
      setKey('');
      setModel(null);
      setLabel('');
      setPriceIn('');
      setPriceOut('');
      setMaxOutput('');
      await onAdded();
    });
  };

  return (
    <form onSubmit={add} aria-label={t('ai.models.add')}>
      <SettingRow
        id={`${uid}-ai-add-provider`}
        label={t('ai.models.addTo')}
        control={
          <select
            id={`${uid}-ai-add-provider`}
            value={fresh ? NEW : providerId}
            onChange={(e) => {
              setProviderId(e.target.value);
              setModel(null);
            }}
          >
            {data.providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value={NEW}>{t('ai.models.newProvider')}</option>
          </select>
        }
      />
      {fresh && (
        <>
          <SettingRow
            id={`${uid}-ai-add-kind`}
            plain
            label={t('ai.models.newKind')}
            control={
              <Segmented
                label={t('ai.models.newKind')}
                value={kind}
                options={['anthropic', 'openai'] as const}
                text={(p) => t(p === 'anthropic' ? 'ai.provider.anthropic' : 'ai.provider.openai')}
                onChange={(k) => {
                  setKind(k);
                  setModel(null);
                }}
              />
            }
          />
          {kind === 'openai' && (
            <SettingRow
              id={`${uid}-ai-add-server`}
              label={t('ai.models.newServer')}
              control={
                <select id={`${uid}-ai-add-server`} value={server} onChange={(e) => setServer(e.target.value as ServerKind)}>
                  {SERVERS.map((k) => (
                    <option key={k} value={k}>
                      {t(`ai.server.${k}`)}
                    </option>
                  ))}
                </select>
              }
            />
          )}
          {kind === 'openai' && (
            <SettingRow
              id={`${uid}-ai-add-url`}
              label={t('ai.models.newUrl')}
              control={
                <input
                  id={`${uid}-ai-add-url`}
                  className="set-input wide"
                  required
                  spellCheck={false}
                  placeholder="https://api.openai.com/v1"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                />
              }
            />
          )}
          <SettingRow
            id={`${uid}-ai-add-key`}
            label={t('ai.models.newKey')}
            control={
              <input
                id={`${uid}-ai-add-key`}
                className="set-input wide"
                type="password"
                autoComplete="off"
                spellCheck={false}
                required={kind === 'anthropic'}
                placeholder={kind === 'openai' ? 'sk-…' : 'sk-ant-…'}
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
            }
          />
        </>
      )}
      <SettingRow
        id={`${uid}-ai-add-model`}
        label={t('ai.models.newModel')}
        description={written ? t('ai.model.otherDesc') : undefined}
        control={
          claude ? (
            // Another provider starts its choice over.
            <ClaudeModel key={providerId} id={`${uid}-ai-add-model`} org={org} provider={fresh ? undefined : providerId} known={claudeChoices} value={modelValue} onChange={setModel} />
          ) : (
            <input id={`${uid}-ai-add-model`} className="set-input" required spellCheck={false} placeholder="gpt-…" value={modelValue} onChange={(e) => setModel(e.target.value)} />
          )
        }
      />
      <SettingRow
        id={`${uid}-ai-add-label`}
        label={t('ai.models.label')}
        control={<input id={`${uid}-ai-add-label`} className="set-input" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} />}
      />
      {!claude && (
        <SettingRow
          id={`${uid}-ai-add-max-output`}
          label={t('ai.models.maxOutput')}
          control={
            <input
              id={`${uid}-ai-add-max-output`}
              className="set-input narrow"
              type="number"
              min={256}
              step={1}
              placeholder="16384"
              value={maxOutput}
              onChange={(e) => setMaxOutput(e.target.value)}
            />
          }
        />
      )}
      {(!claude || written) && (
        <SettingRow
          id={`${uid}-ai-add-price-in`}
          label={t('ai.models.newPrices')}
          description={t(claude ? 'ai.model.otherPrices' : 'sec.ai.pricesDesc')}
          control={
            <>
              <input
                id={`${uid}-ai-add-price-in`}
                className="set-input narrow"
                aria-label={t('ai.models.newPriceIn')}
                placeholder={t('sec.ai.priceIn')}
                type="number"
                min={0}
                step="any"
                required={!claude}
                value={priceIn}
                onChange={(e) => setPriceIn(e.target.value)}
              />
              <input
                className="set-input narrow"
                aria-label={t('ai.models.newPriceOut')}
                placeholder={t('sec.ai.priceOut')}
                type="number"
                min={0}
                step="any"
                required={!claude}
                value={priceOut}
                onChange={(e) => setPriceOut(e.target.value)}
              />
            </>
          }
        />
      )}
      <div className="set-foot">
        <div className="set-foot-start">
          <ErrorText>{action.error}</ErrorText>
        </div>
        <button type="submit" className="btn" disabled={action.busy || (claude && !modelValue)}>
          {t('ai.models.addButton')}
        </button>
      </div>
    </form>
  );
}
