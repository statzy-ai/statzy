import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { AppWindow, LogIn, Unplug } from 'lucide-react';
import { activeTeamId, api, type MyAppAccount } from '../api';
import { t } from '../i18n';
import { useLocation, useNavigate } from '../router';
import { ErrorText, formatDate, Icon, Notice, useAction, LoadFailed, StaleNotice } from '../ui';
import { ON_OPEN, useQuery } from '../lib/query';

/**
 * The person's own accounts in the team's applications (MCP-10): those that
 * a lead set to use each person's account. Connecting one sends the browser
 * to the application's own sign-in, which sends it back here. Nothing shows
 * when the team has none.
 */
export function MyAppsSection() {
  const uid = useId();
  const section = useRef<HTMLElement>(null);
  const { data, error, reload } = useQuery(['myApps', activeTeamId()], () => api.myApps(), ON_OPEN);
  const action = useAction();
  // What the application's sign-in came back with: the address says it once, then forgets it. Any link can say
  // the same, so "connected" shows only for an application the server lists as connected, and a failure is a word
  // of the server's (refused, expired, failed) said in the page's own words.
  const [back] = useState(() => {
    const q = new URLSearchParams(location.search);
    return { app: q.get('app'), error: q.get('app_error') };
  });
  const failed = back.error ? t(back.error === 'refused' ? 'myApps.error.refused' : back.error === 'expired' ? 'myApps.error.expired' : 'myApps.error.failed') : '';
  const [notice, setNotice] = useState('');
  const welcomed = useRef(false);
  useEffect(() => {
    if (welcomed.current || !back.app || !data) return;
    welcomed.current = true;
    if (data.apps.some((a) => a.name === back.app && a.connected_at)) setNotice(t('myApps.connected', { name: back.app }));
  }, [back, data]);
  const go = useNavigate();
  const { path } = useLocation();
  const forget = useEffectEvent(() => {
    const toApps = location.hash === '#apps';
    // Through the tab, so the address it keeps for itself forgets the flags too.
    go(`${path}${location.hash}`, { replace: true });
    if (toApps) section.current?.scrollIntoView();
  });
  // Once, for what the address said on arriving.
  useEffect(() => {
    if (back.app || back.error) forget();
  }, [back]);

  if (!data) return error ? <LoadFailed error={error} retry={reload} /> : null;
  if (!data.apps.length && !back.error) return null;

  const connect = (a: MyAppAccount) =>
    void action.run(async () => {
      const { url } = await api.connectApp(a.name);
      // The application's own page: the person signs in there, as themselves.
      location.assign(url);
    });
  const disconnect = (a: MyAppAccount) => {
    void action.confirmRun(t('myApps.confirmDisconnect', { name: a.name }), { confirm: t('myApps.disconnect') }, async () => {
      await api.disconnectApp(a.name);
      setNotice(t('myApps.disconnected', { name: a.name }));
      await reload();
    });
  };

  // #apps in an address (from a link that asks to connect an account) scrolls here: that id stays as it is.
  return (
    <section className="panel stack" id="apps" ref={section} aria-labelledby={`${uid}-apps-title`}>
      <h2 className="row" id={`${uid}-apps-title`}>
        <Icon icon={AppWindow} />
        {t('myApps.title')}
      </h2>
      <p className="muted">{t('myApps.intro')}</p>
      {error && <StaleNotice error={error} retry={reload} />}
      {notice && (
        <Notice tone="good" onClose={() => setNotice('')}>
          <p>{notice}</p>
        </Notice>
      )}
      {failed && <ErrorText>{failed}</ErrorText>}
      <ErrorText>{action.error}</ErrorText>
      <ul className="link-list">
        {data.apps.map((a) => (
          <li key={a.name}>
            <div className="stack-tight grow">
              <strong>{a.name}</strong>
              {a.description && <span className="muted small">{a.description}</span>}
              <span className="muted small">
                {a.connected_at ? t('myApps.since', { when: formatDate(a.connected_at) }) : t(a.sign_in === 'person' ? 'myApps.needed' : 'myApps.optional')}
              </span>
            </div>
            {a.connected_at && <span className="tag good">{t('myApps.isConnected')}</span>}
            <button type="button" className={`btn btn-small${a.connected_at ? '' : ' btn-primary'}`} disabled={action.busy} onClick={() => connect(a)}>
              <Icon icon={LogIn} />
              {a.connected_at ? t('myApps.reconnect') : t('myApps.connect')}
            </button>
            {a.connected_at && (
              <button type="button" className="btn btn-small btn-ghost" disabled={action.busy} aria-label={t('myApps.disconnectNamed', { name: a.name })} onClick={() => void disconnect(a)}>
                <Icon icon={Unplug} />
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
