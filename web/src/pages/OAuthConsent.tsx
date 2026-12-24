import { useId, useState, type FormEvent } from 'react';
import { TriangleAlert } from 'lucide-react';
import { errorText, oauthApi } from '../api';
import { t } from '../i18n';
import { FORMS, useQuery } from '../lib/query';
import { ErrorText, Icon } from '../ui';
import { AuthFrame } from './AuthFrame';

/**
 * Connecting an AI client to the person's account (OAuth): who asks, where the answer goes, for which of their
 * teams, and what it may then do: what they may do themselves, never more. Allowed or denied, the browser goes back
 * to the application. Shown signed in only (signed out, the sign-in page comes first, at this address).
 */
export function OAuthConsent({ request, go = (url) => window.location.assign(url) }: { request: string; /** Where the browser goes with the answer (a test watches it). */ go?: (url: string) => void }) {
  const uid = useId();
  const { data: view, error: unread } = useQuery(['connectRequest', request], () => oauthApi.request(request), FORMS);
  const [chosen, setTeam] = useState<string | null>(null);
  const team = chosen ?? view?.teams[0]?.ref ?? '';
  const [readOnly, setReadOnly] = useState(false);
  const [failed, setError] = useState('');
  const error = failed || unread;
  const [busy, setBusy] = useState(false);

  const answer = async (allow: boolean) => {
    setBusy(true);
    setError('');
    try {
      const { redirect } = await oauthApi.answer(request, allow ? { allow: true, team, ...(readOnly ? { read_only: true } : {}) } : { allow: false });
      // Back to the application, with its code or the refusal.
      go(redirect);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void answer(true);
  };

  return (
    <AuthFrame>
      <form className="auth-card oauth-consent" onSubmit={submit} aria-labelledby={`${uid}-title`}>
        <h1 id={`${uid}-title`} className="auth-title">
          {t('oauth.consent.title')}
        </h1>
        {!view ? (
          error ? <ErrorText>{error}</ErrorText> : <p className="muted">{t('app.loading')}</p>
        ) : (
          <>
            <p className="auth-lead">{t('oauth.consent.lead', { client: view.client })}</p>
            <p className="small oauth-sent-to">
              <Icon icon={TriangleAlert} />
              <span>{view.sent_to === 'localhost' ? t('oauth.consent.sentToLocal') : t('oauth.consent.sentTo', { site: view.sent_to })}</span>
            </p>
            {view.teams.length === 0 ? (
              <ErrorText>{t('oauth.consent.noTeam')}</ErrorText>
            ) : (
              <label className="field">
                <span>{t('oauth.consent.team')}</span>
                <select value={team} onChange={(e) => setTeam(e.target.value)}>
                  {view.teams.map((x) => (
                    <option key={x.ref} value={x.ref}>
                      {`${x.name} · ${x.organization} (${t(`role.${x.role}` as Parameters<typeof t>[0])})`}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="check">
              <input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} />
              <span>{t('oauth.consent.readOnly')}</span>
            </label>
            <ul className="oauth-may small">
              <li>{t('oauth.consent.may.read')}</li>
              {!readOnly && <li>{t('oauth.consent.may.write')}</li>}
              <li>{t('oauth.consent.may.never')}</li>
            </ul>
            <p className="muted small">{t('oauth.consent.end')}</p>
            <ErrorText>{error}</ErrorText>
            <div className="row">
              <button type="submit" className="btn btn-primary" disabled={busy || !team}>
                {t('oauth.consent.allow')}
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => void answer(false)}>
                {t('oauth.consent.deny')}
              </button>
            </div>
          </>
        )}
      </form>
    </AuthFrame>
  );
}
