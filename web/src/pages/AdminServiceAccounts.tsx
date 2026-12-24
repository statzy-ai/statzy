import { useId, useState, type FormEvent } from 'react';
import { Bot, KeyRound, Pencil, Trash2, TriangleAlert } from 'lucide-react';
import { admin, type ServiceAccount, type TeamAdmin } from '../api';
import { plural, relativeTime, t, type MessageKey } from '../i18n';
import { CopyButton, Dialog, ErrorText, formatDay, Icon, ListTable, LoadFailed, PageLoading, SettingsSection, useAction } from '../ui';
import { FORMS, useQuery } from '../lib/query';

const ROLES: ServiceAccount['role'][] = ['viewer', 'editor'];
/** How long a new token lasts: days, or 0 until revoked. As a person's own tokens. */
const EXPIRY_DAYS = [30, 90, 365, 0] as const;

type Areas = TeamAdmin['areas'];

/** The areas it reads, by their names. */
function areaNames(slugs: string[], areas: Areas): string {
  return slugs.map((s) => areas.find((a) => a.id === s)?.name ?? s).join(', ');
}

/** The team's areas to tick: those of the account. */
function AreaPicks({ areas, picked, onChange }: { areas: Areas; picked: readonly string[]; onChange: (next: string[]) => void }) {
  if (!areas.length) return null;
  return (
    <fieldset className="check-grid">
      <legend>{t('service.areasLabel')}</legend>
      {areas.map((a) => (
        <label key={a.id} className="check">
          <input
            type="checkbox"
            checked={picked.includes(a.id)}
            onChange={(e) => onChange(e.target.checked ? [...picked, a.id] : picked.filter((s) => s !== a.id))}
          />
          <span>{a.name}</span>
        </label>
      ))}
      <p className="muted small">{t('service.areasHint')}</p>
    </fieldset>
  );
}

/**
 * A team's service accounts (PLAT-5): members that are not people, for a nightly job, a spreadsheet or an agent. Each
 * has a role and areas, and tokens of its own that keep working when the lead who made them leaves. They never sign
 * in, are not in the lists of people, and nothing is mailed to them.
 */
export function ServiceAccounts({ team, areas }: { team: string; areas: Areas }) {
  const { data, error, reload } = useQuery(['admin', 'serviceAccounts', team], () => admin.serviceAccounts(team), FORMS);
  const action = useAction();
  const uid = useId();
  const [name, setName] = useState('');
  const [role, setRole] = useState<ServiceAccount['role']>('viewer');
  const [picked, setPicked] = useState<string[]>([]);
  const [editing, setEditing] = useState<ServiceAccount | null>(null);
  /** The account whose tokens are open, by its id: its tokens follow the list as it reloads. */
  const [tokensOf, setTokensOf] = useState<string | null>(null);
  if (!data) return error ? <LoadFailed error={error} retry={reload} /> : <PageLoading />;

  const add = (e: FormEvent) => {
    e.preventDefault();
    void action.run(async () => {
      const made = await admin.createServiceAccount(team, { name: name.trim(), role, areas: picked });
      setName('');
      setPicked([]);
      await reload();
      // Made to be used: its first token is the next step.
      setTokensOf(made.id);
    });
  };
  const remove = (a: ServiceAccount) =>
    void action.confirmRun(t('service.deleteConfirm', { name: a.name }), { danger: true, confirm: t('common.delete') }, async () => {
      await admin.deleteServiceAccount(team, a.id);
      await reload();
    });
  const open = data.accounts.find((a) => a.id === tokensOf) ?? null;

  return (
    <SettingsSection wide title={plural(data.accounts.length, 'service.total.one', 'service.total.other')} description={t('service.intro')}>
      <ErrorText>{action.error}</ErrorText>
      {data.accounts.length > 0 && (
        <ListTable
          label={t('team.tab.service')}
          rows={data.accounts}
          rowKey={(a) => a.id}
          columns={[
            {
              key: 'name',
              kind: 'name',
              width: 'minmax(180px, 1.2fr)',
              title: t('service.col.name'),
              cell: (a) => (
                <>
                  <span className="lt-title">
                    <Icon icon={Bot} />
                    {a.name}
                  </span>
                  <span className="lt-sub">
                    {t(`role.${a.role}` as MessageKey)}
                    {a.areas.length > 0 && ` · ${areaNames(a.areas, areas)}`}
                  </span>
                </>
              ),
            },
            {
              key: 'tokens',
              kind: 'text',
              width: 'minmax(0, 1fr)',
              title: t('service.col.tokens'),
              cell: (a) => {
                if (!a.tokens.length) return <span className="muted">{t('service.noTokens')}</span>;
                const used = a.tokens.map((k) => k.last_used_at).filter((w): w is string => w !== null).sort().at(-1);
                return (
                  <>
                    {plural(a.tokens.length, 'service.tokens.one', 'service.tokens.other')}
                    <span className="muted"> · {used ? t('connect.lastUsed', { when: relativeTime(used) }) : t('connect.neverUsed')}</span>
                  </>
                );
              },
            },
            {
              key: 'actions',
              kind: 'controls',
              width: 'max-content',
              title: t('common.actions'),
              quietTitle: true,
              cell: (a) => (
                <>
                  <button type="button" className="btn btn-small btn-ghost" disabled={action.busy} onClick={() => setTokensOf(a.id)}>
                    <Icon icon={KeyRound} />
                    {t('service.tokensButton')}
                  </button>
                  <button type="button" className="btn btn-small btn-ghost" disabled={action.busy} aria-label={`${t('service.edit')} ${a.name}`} title={t('service.edit')} onClick={() => setEditing(a)}>
                    <Icon icon={Pencil} />
                  </button>
                  <button type="button" className="btn btn-small btn-ghost btn-danger-quiet" disabled={action.busy} aria-label={`${t('common.delete')} ${a.name}`} onClick={() => remove(a)}>
                    <Icon icon={Trash2} />
                  </button>
                </>
              ),
            },
          ]}
        />
      )}
      <form className="set-row stack-tight" onSubmit={add} aria-labelledby={`${uid}-new`}>
        <h3 id={`${uid}-new`} className="small">
          {t('service.new')}
        </h3>
        <div className="row">
          <label className="field grow">
            <span>{t('service.col.name')}</span>
            <input value={name} required maxLength={80} placeholder={t('service.namePlaceholder')} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>{t('service.roleLabel')}</span>
            <select value={role} onChange={(e) => setRole(e.target.value as ServiceAccount['role'])}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {t(`role.${r}` as MessageKey)}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn btn-primary field-button" disabled={action.busy || !name.trim()}>
            {t('service.add')}
          </button>
        </div>
        <AreaPicks areas={areas} picked={picked} onChange={setPicked} />
      </form>
      {editing && (
        <EditAccount
          team={team}
          account={editing}
          areas={areas}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await reload();
          }}
        />
      )}
      {open && <AccountTokens team={team} account={open} maxDays={data.max_days} onClose={() => setTokensOf(null)} reload={reload} />}
    </SettingsSection>
  );
}

/** A service account's name, role and areas. */
function EditAccount({ team, account, areas, onClose, onSaved }: { team: string; account: ServiceAccount; areas: Areas; onClose: () => void; onSaved: () => Promise<void> }) {
  const uid = useId();
  const action = useAction();
  const [name, setName] = useState(account.name);
  const [role, setRole] = useState(account.role);
  const [picked, setPicked] = useState<string[]>(account.areas);
  const save = (e: FormEvent) => {
    e.preventDefault();
    void action.run(async () => {
      await admin.updateServiceAccount(team, account.id, { name: name.trim(), role, areas: picked });
      await onSaved();
    });
  };
  return (
    <Dialog onClose={onClose} labelledBy={`${uid}-title`}>
      <form onSubmit={save}>
        <div className="modal-head">
          <h2 id={`${uid}-title`}>{t('service.editTitle', { name: account.name })}</h2>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
        </div>
        <div className="modal-body stack">
          <ErrorText>{action.error}</ErrorText>
          <label className="field">
            <span>{t('service.col.name')}</span>
            <input value={name} required maxLength={80} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>{t('service.roleLabel')}</span>
            <select value={role} onChange={(e) => setRole(e.target.value as ServiceAccount['role'])}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {t(`role.${r}` as MessageKey)}
                </option>
              ))}
            </select>
          </label>
          <AreaPicks areas={areas} picked={picked} onChange={setPicked} />
          <div className="row">
            <button type="submit" className="btn btn-primary" disabled={action.busy || !name.trim()}>
              {t('common.save')}
            </button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}

/** A service account's tokens: those that still work, revoked one by one, and a new one shown once. */
function AccountTokens({ team, account, maxDays, onClose, reload }: { team: string; account: ServiceAccount; maxDays: number | null; onClose: () => void; reload: () => Promise<void> }) {
  const uid = useId();
  const action = useAction();
  const choices = EXPIRY_DAYS.filter((d) => maxDays === null || (d !== 0 && d <= maxDays));
  const [name, setName] = useState('');
  const [days, setDays] = useState<number>(() => (maxDays !== null && maxDays < 90 ? (choices.at(-1) ?? maxDays) : 90));
  const [scope, setScope] = useState<'mcp' | 'api'>('api');
  const [readOnly, setReadOnly] = useState(true);
  const [made, setMade] = useState<{ token: string; url: string } | null>(null);

  const create = (e: FormEvent) => {
    e.preventDefault();
    void action.run(async () => {
      const r = await admin.createServiceToken(team, account.id, { name: name.trim() || account.name, expires_days: days, scope, read_only: scope === 'mcp' && readOnly });
      setMade({ token: r.token, url: r.scope === 'api' ? r.api_url : r.mcp_url });
      setName('');
      await reload();
    });
  };
  const revoke = (prefix: string) =>
    void action.confirmRun(t('service.revokeConfirm', { prefix, name: account.name }), { danger: true, confirm: t('connect.revoke') }, async () => {
      await admin.revokeServiceToken(team, account.id, prefix);
      await reload();
    });

  return (
    <Dialog onClose={onClose} labelledBy={`${uid}-title`}>
      <div className="modal-head">
        <h2 id={`${uid}-title`}>{t('service.tokensTitle', { name: account.name })}</h2>
        <button type="button" className="btn" onClick={onClose}>
          {t('common.close')}
        </button>
      </div>
      <div className="modal-body stack">
        <ErrorText>{action.error}</ErrorText>
        {made && (
          <div className="stack-tight">
            <div className="code-row">
              <code>{made.token}</code>
              <CopyButton text={made.token} />
            </div>
            <p className="warn-text">
              <Icon icon={TriangleAlert} />
              {t('connect.copyNow')}
            </p>
            <p className="muted small">{t('service.tokenUse', { url: made.url })}</p>
          </div>
        )}
        {account.tokens.length === 0 ? (
          <p className="muted">{t('service.noTokens')}</p>
        ) : (
          <ul className="token-list">
            {account.tokens.map((k) => (
              <li key={k.prefix}>
                <span>
                  <strong>{k.name}</strong> <span className="muted small">{k.prefix}…</span> <span className="tag">{t(k.scope === 'api' ? 'connect.kind.api' : 'connect.kind.mcp')}</span>
                  {k.read_only && <span className="tag">{t('connect.readOnlyTag')}</span>}
                </span>
                <span className="muted small">
                  {k.last_used_at ? t('connect.lastUsed', { when: relativeTime(k.last_used_at) }) : t('connect.neverUsed')} ·{' '}
                  {k.expires_at ? t('connect.expires', { date: formatDay(k.expires_at) }) : t('connect.noExpiry')}
                </span>
                <button type="button" className="btn btn-small btn-ghost btn-danger-quiet" disabled={action.busy} aria-label={`${t('connect.revoke')} ${k.name}`} onClick={() => revoke(k.prefix)}>
                  <Icon icon={Trash2} />
                  {t('connect.revoke')}
                </button>
              </li>
            ))}
          </ul>
        )}
        <form className="stack-tight" onSubmit={create} aria-labelledby={`${uid}-new`}>
          <h3 id={`${uid}-new`} className="small">
            {t('service.newToken')}
          </h3>
          <div className="row">
            <label className="field grow">
              <span>{t('connect.tokenName')}</span>
              <input value={name} maxLength={80} placeholder={account.name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="field">
              <span>{t('service.tokenKind')}</span>
              <select value={scope} onChange={(e) => setScope(e.target.value as 'mcp' | 'api')}>
                <option value="api">{t('service.tokenKind.api')}</option>
                <option value="mcp">{t('service.tokenKind.mcp')}</option>
              </select>
            </label>
            <label className="field">
              <span>{t('connect.expiry')}</span>
              <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {choices.map((d) => (
                  <option key={d} value={d}>
                    {t(`connect.expiry.${d}` as MessageKey)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {scope === 'mcp' && (
            <label className="check">
              <input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} />
              <span>{t('connect.readOnly')}</span>
            </label>
          )}
          {maxDays !== null && <p className="muted small">{t('service.expiryLimited', { days: maxDays })}</p>}
          <div>
            <button type="submit" className="btn btn-primary" disabled={action.busy}>
              {t('connect.create')}
            </button>
          </div>
        </form>
      </div>
    </Dialog>
  );
}
