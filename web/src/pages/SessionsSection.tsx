import { useCallback, useEffect, useState } from 'react';
import { LogOut, MonitorSmartphone } from 'lucide-react';
import { errorText, security, type OpenSession } from '../api';
import { plural, relativeTime, t } from '../i18n';
import { confirmAction, ErrorText, formatDate, Icon, Notice, RetryError, useAction } from '../ui';

/**
 * Where the person is signed in: each browser, from which address, since when
 * and when it was last used. They end one they do not recognise, or every
 * one but this. A session unused for a week ends by itself, or sooner when the
 * organization sets a shorter idle limit (Security). `changed` goes
 * up when something else on the page ended sessions (a new password, turning
 * on two-step sign-in): the list is read again.
 */
export function SessionsSection({ changed = 0 }: { changed?: number }) {
  const [sessions, setSessions] = useState<OpenSession[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const action = useAction();

  // A failed read says so with a way to try again; one that works clears it.
  const load = useCallback(() => {
    setLoadError('');
    return security.sessions().then(
      (r) => setSessions(r.sessions),
      (err: unknown) => setLoadError(errorText(err)),
    );
  }, []);
  useEffect(() => {
    void load();
  }, [load, changed]);

  const end = async (which: string) => {
    if (which === 'others' && !(await confirmAction(t('sessions.confirmOthers'), { danger: true, confirm: t('sessions.endOthers') }))) return;
    setNotice('');
    void action.run(async () => {
      const { ended } = await security.endSessions(which);
      setNotice(plural(ended, 'sessions.ended.one', 'sessions.ended.other'));
      await load();
    });
  };

  const others = (sessions ?? []).filter((s) => !s.current).length;
  return (
    <section className="panel stack">
      <h2 className="row">
        <Icon icon={MonitorSmartphone} />
        {t('sessions.title')}
      </h2>
      <p className="muted">{t('sessions.intro')}</p>
      <RetryError error={loadError} retry={load} />
      {notice && (
        <Notice tone="good" onClose={() => setNotice('')}>
          <p>{notice}</p>
        </Notice>
      )}
      {sessions && (
        <ul className="token-list" aria-label={t('sessions.title')}>
          {sessions.map((s) => (
            <li key={s.id}>
              <div className="stack-tight">
                <div className="row">
                  <strong>{s.device || t('sessions.unknownDevice')}</strong>
                  {s.current && <span className="tag good">{t('sessions.current')}</span>}
                </div>
                <span className="muted small">
                  {[s.address, t('sessions.lastUsed', { when: relativeTime(s.last_seen_at) }), t('sessions.since', { date: formatDate(s.created_at) })].filter(Boolean).join(' · ')}
                </span>
              </div>
              {!s.current && (
                <button type="button" className="btn btn-small btn-ghost btn-danger-quiet" disabled={action.busy} onClick={() => void end(s.id)}>
                  <Icon icon={LogOut} />
                  {t('sessions.end')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {others > 0 && (
        <div className="row">
          <button type="button" className="btn btn-small" disabled={action.busy} onClick={() => void end('others')}>
            <Icon icon={LogOut} />
            {t('sessions.endOthers')}
          </button>
        </div>
      )}
      <ErrorText>{action.error}</ErrorText>
    </section>
  );
}
