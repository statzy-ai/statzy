import { useState } from 'react';
import { api, errorText, isApiError, type DashboardAccess } from '../../api';
import { useDashboardAccess } from '../../queries';
import { t, type MessageKey } from '../../i18n';
import { ErrorText, Notice } from '../../ui';

type Grant = 'none' | 'view' | 'edit';
type Member = DashboardAccess['members'][number];

/** Why a member has the access they have, in a word: the first reason that applies. */
function reason(m: Member, access: DashboardAccess): MessageKey | null {
  if (m.owner) return 'access.why.owner';
  if (m.grant) return 'access.why.granted';
  if (m.role === 'lead' && access.visibility !== 'private') return 'access.why.lead';
  if (access.visibility === 'team') return 'access.why.team';
  if (access.visibility === 'area' && m.in_area) return 'access.why.area';
  return null;
}

/**
 * Who in the team sees and edits a dashboard, for its owner and the team's
 * leads: who it is for (set when publishing), who edits it, and access
 * granted to single people, which extends what their role allows.
 */
export function AccessPanel({
  name,
  readFor,
  onChanged,
}: {
  name: string;
  /** Who the published version is for (its version and visibility): published again for others, it is read again. */
  readFor?: string | undefined;
  onChanged: () => void;
}) {
  const read = useDashboardAccess(name, readFor ?? '');
  const access = read.data;
  const [policy, setPolicy] = useState<'role' | 'listed'>('role');
  const [grants, setGrants] = useState<Record<string, Grant>>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [saved, setSaved] = useState(false);
  const error = failed || read.error;

  // The choices start from what was read: at first, again when published for others, and after a change.
  const [seeded, setSeeded] = useState<DashboardAccess>();
  if (access && access !== seeded) {
    setSeeded(access);
    setPolicy(access.edit_policy);
    setGrants(Object.fromEntries(access.members.map((m) => [m.email, (m.grant ?? 'none') as Grant])));
  }

  if (!access) {
    return (
      <section className="access-panel stack">
        <h3 className="subhead">{t('access.title')}</h3>
        {error ? <ErrorText>{error}</ErrorText> : <p className="muted small">{t('app.loading')}</p>}
      </section>
    );
  }

  const changed = policy !== access.edit_policy || access.members.some((m) => (m.grant ?? 'none') !== grants[m.email]);

  const save = async () => {
    setBusy(true);
    setFailed('');
    setSaved(false);
    try {
      const next = await api.setAccess(name, {
        edit_policy: policy,
        grants: Object.entries(grants)
          .filter(([, g]) => g !== 'none')
          .map(([email, g]) => ({ email, can_edit: g === 'edit' })),
        // What this page read: someone who changed it meanwhile is not overwritten.
        before: {
          edit_policy: access.edit_policy,
          grants: access.members.filter((m) => m.grant).map((m) => ({ email: m.email, can_edit: m.grant === 'edit' })),
        },
      });
      read.set(next);
      setSaved(true);
      onChanged();
    } catch (err) {
      setFailed(errorText(err));
      // Changed by someone else: what they set is shown, for the person to choose again.
      if (isApiError(err, 400, 'dashboard.access_stale')) await read.reload();
    } finally {
      setBusy(false);
    }
  };

  const audience = !access.published
    ? t('access.audience.unpublished')
    : access.visibility === 'area' && access.area
      ? t('access.audience.area', { area: access.area.name })
      : access.visibility === 'team'
        ? t('access.audience.team')
        : access.mine
          ? t('access.audience.private')
          : t('access.audience.privateOf', { owner: access.owner });

  return (
    <section className="access-panel stack">
      <h3 className="subhead">{t('access.title')}</h3>
      <p className="small">
        <strong>{audience}</strong> <span className="muted">{t('access.audienceHint')}</span>
      </p>
      <fieldset className="stack-tight">
        <legend className="small strong">{t('access.policy')}</legend>
        <label className="radio">
          <input type="radio" name="edit-policy" checked={policy === 'role'} onChange={() => setPolicy('role')} />
          {t(access.visibility === 'area' ? 'access.policy.roleArea' : 'access.policy.role')}
        </label>
        <label className="radio">
          <input type="radio" name="edit-policy" checked={policy === 'listed'} onChange={() => setPolicy('listed')} />
          {t('access.policy.listed')}
        </label>
      </fieldset>
      <div className="table-wrap">
        <table className="admin-table access-table">
          <thead>
            <tr>
              <th>{t('access.person')}</th>
              <th>{t('access.now')}</th>
              <th>{t('access.grant')}</th>
            </tr>
          </thead>
          <tbody>
            {access.members.map((m) => {
              const why = reason(m, access);
              return (
                <tr key={m.email}>
                  <td>
                    <span className="strong">{m.name}</span> <span className="muted small">{t(`role.${m.role}` as MessageKey)}</span>
                  </td>
                  <td>
                    {m.edits ? t('access.edits') : m.sees ? t('access.sees') : <span className="muted">{t('access.none')}</span>}
                    {why && (m.edits || m.sees) && <span className="muted small"> · {t(why)}</span>}
                  </td>
                  <td>
                    {m.owner ? (
                      <span className="muted" aria-hidden="true">
                        –
                      </span>
                    ) : (
                      <select
                        aria-label={t('access.grantFor', { name: m.name })}
                        value={grants[m.email] ?? 'none'}
                        onChange={(e) => setGrants({ ...grants, [m.email]: e.target.value as Grant })}
                      >
                        <option value="none">{t('access.grant.none')}</option>
                        <option value="view">{t('access.grant.view')}</option>
                        <option value="edit">{t('access.grant.edit')}</option>
                      </select>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted small">{t('access.grantHint')}</p>
      <ErrorText small>{error}</ErrorText>
      {saved && !changed && (
        <Notice tone="good" onClose={() => setSaved(false)}>
          <p>{t('access.saved')}</p>
        </Notice>
      )}
      <div className="row end">
        <button type="button" className="btn btn-primary" disabled={busy || !changed} onClick={() => void save()}>
          {busy ? t('access.saving') : t('access.save')}
        </button>
      </div>
    </section>
  );
}
