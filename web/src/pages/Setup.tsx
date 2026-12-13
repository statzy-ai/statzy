import { useState, type FormEvent } from 'react';
import { gettingStarted } from '../api';
import { t } from '../i18n';
import { useNavigate } from '../router';
import { ErrorText, useAction } from '../ui';
import { MAX_NAME_LENGTH } from '../../../src/shared/limits';
import { AuthFrame } from './AuthFrame';

/**
 * First run of an installation: its admin names the organization and the
 * first team, and works in that team from then on. There is no team yet, so
 * no app around it: the same frame as signing in, with a way to sign out.
 */
export function Setup({ onDone, onSignOut }: { onDone: () => Promise<void>; onSignOut: () => void }) {
  const navigate = useNavigate();
  const [organization, setOrganization] = useState('');
  const [team, setTeam] = useState('');
  const creating = useAction();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void creating.run(async () => {
      await gettingStarted.setup(organization.trim(), team.trim());
      await onDone();
      navigate('/');
    });
  };

  return (
    <AuthFrame>
      <form className="auth-card setup-card" onSubmit={submit}>
        <h1 className="auth-title">{t('setup.title')}</h1>
        <p className="auth-lead">{t('setup.intro')}</p>
        <label className="field">
          <span>{t('setup.organization')}</span>
          <input value={organization} onChange={(e) => setOrganization(e.target.value)} placeholder={t('setup.organizationHint')} maxLength={MAX_NAME_LENGTH} autoFocus required />
        </label>
        <label className="field">
          <span>{t('setup.team')}</span>
          <input value={team} onChange={(e) => setTeam(e.target.value)} placeholder={t('setup.teamHint')} maxLength={MAX_NAME_LENGTH} required />
        </label>
        <p className="muted small">{t('setup.later')}</p>
        <ErrorText>{creating.error}</ErrorText>
        <button type="submit" className="btn btn-primary" disabled={creating.busy || !organization.trim() || !team.trim()}>
          {creating.busy ? t('setup.creating') : t('setup.create')}
        </button>
        <button type="button" className="btn btn-ghost btn-small" onClick={onSignOut}>
          {t('nav.signOut')}
        </button>
      </form>
    </AuthFrame>
  );
}
