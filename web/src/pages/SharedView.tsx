import { useEffect, useEffectEvent, useMemo, useRef, useState, type FormEvent } from 'react';
import { RefreshCw } from 'lucide-react';
import { ApiError, dataPaths, downloadFile, errorText, getJson, isApiError, linkBase, sharing, teamSharing, teamShareBase, type DashboardData, type FilterValues, type SharedDashboard } from '../api';
import { StatzyMark } from '../brand';
import { currentLanguage, relativeTime, t } from '../i18n';
import { chooseDataFormat, EmptyState, ErrorText, Icon, LanguageSelect } from '../ui';
import { useLocation } from '../router';
import type { SharedLinkAddress } from '../routes';
import { useTabTitle } from '../tabContext';
import { Description } from './dashboard/DashboardHeader';
import { DrillPanel } from './dashboard/DrillPanel';
import { dataValues, FilterBar, filterValuesFrom, parameterValues, toParams, updatedText } from './dashboard/filters';
import { DashboardFrame, type FrameCommand, type FrameRequest } from './dashboard/frame';
import { answerFrameRequest, DashboardTabs } from './dashboard/frameRequests';
import { LateNotice } from './dashboard/LateNotice';
import { TranslatedNote } from './dashboard/LanguagesPanel';
import { PresentBar, presentOptions, presentParams, usePresentation } from './dashboard/present';
import { PageFrame, usePageState } from './dashboard/PageFrame';
import { frameWrapClass, own, useFramePayload } from './dashboard/payload';
import { usePageData } from './dashboard/useDashboardData';
import { downloadDataUrl, exportName } from './dashboard/exportPage';

/**
 * A dashboard shared read-only: the published version, with its filters,
 * downloads and detail lists, its queries run as whoever shared it. Opened
 * with a share link (no account needed, its own page), or shared with the
 * person's team by another team of the organization (inside the app).
 *
 * A link may also be shown inside another site (/embed/…): without the
 * platform's bar, with its title and filters unless the site hides them, and
 * telling the site its height so the frame fits it. A signed link's view comes
 * with a token the site's server signed (#jwt=… in the address): it goes with
 * every request, and the filters it fixes are not offered.
 */

/** Where it comes from: a link anyone holding it opens, or another team that shared it with this one. */
export type SharedSource = { kind: 'link'; token: string } | { kind: 'team'; id: string };

/** How a page embedded in another site shows: its title and its filters, unless the site hides them (?title=0, ?filters=0). */
export interface EmbedOptions {
  title: boolean;
  filters: boolean;
}

/** What the address of an embedded page says about how it looks, not about its filters. */
const DISPLAY = ['title', 'filters', 'theme', 'lang'];

/** The token a site's server signed for this view of an embedded page, from the address (#jwt=…); none when it is malformed. */
function signedToken(): string | undefined {
  const m = /(?:^#|&)jwt=([^&]+)/.exec(location.hash);
  if (!m) return undefined;
  try {
    return decodeURIComponent(m[1]!);
  } catch {
    // A broken escape (%E0%A4%A): the page asks for a token rather than falling over.
    return undefined;
  }
}

const KEY = (token: string) => `share-key:${token}`;

function savedKey(token: string): string | undefined {
  try {
    return sessionStorage.getItem(KEY(token)) ?? undefined;
  } catch {
    return undefined;
  }
}

function forgetKey(token: string) {
  try {
    sessionStorage.removeItem(KEY(token));
  } catch {
    // Nothing was stored.
  }
}

/** A dashboard opened from a link; inside another site's page, with what that site asked to show (?title=0, ?filters=0). */
export function SharedLink({ link, query, theme }: { link: SharedLinkAddress; query: URLSearchParams; theme: 'light' | 'dark' }) {
  return (
    <SharedView
      source={{ kind: 'link', token: link.token }}
      theme={theme}
      embed={link.embedded ? { title: query.get('title') !== '0', filters: query.get('filters') !== '0' } : undefined}
    />
  );
}

export function SharedView({ source, theme, embed }: { source: SharedSource; theme: 'light' | 'dark'; embed?: EmbedOptions | undefined }) {
  const { query } = useLocation();
  const fromTeam = source.kind === 'team';
  // A team's share has no link, password or key: the session says who may open it.
  const token = source.kind === 'link' ? source.token : '';
  // A signed view's token is kept in memory only, and stands in for a password's key.
  const [signed] = useState(() => (embed ? signedToken() : undefined));
  const [key, setKey] = useState<string | undefined>(() => (fromTeam ? undefined : (signed ?? savedKey(token))));
  /**
   * gone: the link does not work (404). failed: it could not be read now, and can be tried again.
   * token: a signed link opened without a valid token (on its own, or after its token expired).
   */
  const [dash, setDash] = useState<SharedDashboard | null | 'gone' | 'password' | 'token' | { failed: string }>(null);
  const [attempt, setAttempt] = useState(0);
  // The display names (DISPLAY) are reserved: filterValuesFrom leaves them out.
  const [values, setValues] = useState<FilterValues>(() => filterValuesFrom(query));
  const [display] = useState(() => DISPLAY.flatMap((k) => (embed && query.get(k) !== null ? [[k, query.get(k)!] as const] : [])));
  const root = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState(() => query.get('tab') ?? '');
  // On a wall screen (?present=1): only the page, its data read again, its tabs taking turns if asked.
  const [wall] = useState(() => (embed ? null : presentOptions(query)));
  const [kept] = useState(() => (embed ? [] : presentParams(query)));
  const [drill, setDrill] = useState<Extract<FrameRequest, { type: 'drill' }> | null>(null);
  const [password, setPassword] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [snapshotting, setSnapshotting] = useState(false);
  const [command, setCommand] = useState<FrameCommand | null>(null);
  const [frameError, setFrameError] = useState<string | null>(null);
  const base = source.kind === 'link' ? linkBase(token) : teamShareBase(source.id);
  const sourceKey = source.kind === 'link' ? `link:${source.token}` : `team:${source.id}`;

  /** The unlock key stopped working (it lasts 12 hours, also past a restart of the server): the password again. A signed view's token expired: the site's page must be loaded again. */
  const locked = (err?: unknown) => {
    // A team share has no password: a 401 there is the person's session, said as such, never a password form.
    if (source.kind === 'team') {
      setError(errorText(err));
      return;
    }
    if (signed || (err instanceof ApiError && err.code === 'share.token_needed')) {
      setDash('token');
      return;
    }
    forgetKey(token);
    setKey(undefined);
    setDash('password');
  };

  // In the reader's language when the page has translations into it, unless they ask for it as written.
  const [asWritten, setAsWritten] = useState(false);
  const lang = asWritten ? null : currentLanguage();
  const open = useEffectEvent((): Promise<SharedDashboard> => (source.kind === 'link' ? sharing.open(source.token, key, lang) : teamSharing.open(source.id, lang)));
  const notOpened = useEffectEvent((err: unknown) => {
    if (isApiError(err, 401) && !fromTeam && err instanceof ApiError && err.code === 'share.token_needed') setDash('token');
    else if (isApiError(err, 401) && !fromTeam) {
      if (key) forgetKey(token);
      setDash('password');
    } else if (isApiError(err, 404)) setDash('gone');
    else setDash({ failed: errorText(err) });
  });
  // The source by its key: the same link or share as a new object reads nothing again.
  useEffect(() => {
    let live = true;
    open().then(
      (d) => live && setDash(d),
      (err: unknown) => live && notOpened(err),
    );
    return () => {
      live = false;
    };
  }, [sourceKey, key, attempt, lang]);

  const page = dash && typeof dash === 'object' && !('failed' in dash) ? dash : null;
  useTabTitle(page?.title);
  const tabs = page ? (page.doc.tabs ?? []) : [];
  const activeTab = tabs.some((x) => x.id === tab) ? tab : tabs[0]?.id;
  const valuesKey = JSON.stringify(values);
  // What-if parameters never reach a query: moving one draws the page again with the data it has.
  const asked = dataValues(values, page?.doc.filters);
  const shown = page ? String(page.version.number) : '';

  // The filters stay in a link's address, so it can be passed on as it is seen; an embedded page keeps how it looks, but not its token.
  const writeAddress = useEffectEvent(() => {
    if (!page || fromTeam) return;
    const url = toParams(values);
    if (activeTab && activeTab !== tabs[0]?.id) url.set('tab', activeTab);
    for (const [k, v] of display) url.set(k, v);
    for (const [k, v] of kept) url.set(k, v);
    const qs = url.toString();
    history.replaceState(null, '', `/${embed ? 'embed' : 's'}/${encodeURIComponent(token)}${qs ? `?${qs}` : ''}`);
  });
  useEffect(() => writeAddress(), [shown, valuesKey, activeTab]);

  // The same reading as a dashboard's (debounced, other tabs loaded quietly, live data read again), from the share.
  const { data, loading, error, setError, reread } = usePageData({
    page,
    shownVersion: shown,
    values: asked,
    activeTab,
    source: {
      read: (params, signal) => getJson<DashboardData>(dataPaths(base).data(params), key, signal),
      key,
      // A link whose key expired asks for its password again; a signed view whose token expired, for the site's page.
      handled: (err) => {
        if (!isApiError(err, 401)) return false;
        locked(err);
        return true;
      },
    },
  });
  usePresentation(wall, { tabs, activeTab, setTab, reread });

  const payload = useFramePayload(page, data, { theme, loading, tab: activeTab, version: shown, parameters: parameterValues(values, page?.doc.filters) });
  // A page made outside the platform gets the same data, and draws itself.
  const pageState = usePageState(payload, loading);

  // Inside another site's frame: its height, each time it changes, so the site can fit the frame to it.
  useEffect(() => {
    const el = root.current;
    if (!embed || !el || window.parent === window || typeof ResizeObserver === 'undefined') return;
    let last = 0;
    const tell = () => {
      const height = Math.ceil(el.getBoundingClientRect().height);
      if (height === last) return;
      last = height;
      window.parent.postMessage({ type: 'pt-embed-height', height }, '*');
    };
    const observer = new ResizeObserver(tell);
    observer.observe(el);
    tell();
    return () => observer.disconnect();
  }, [embed, dash]);

  // Inside another site's frame, through its embed script (/embed.js): it hears when the page is ready and how its
  // filters change, and may set those the viewer could set, never one a signed view's token fixes.
  const shownDash = dash && typeof dash === 'object' && 'doc' in dash ? dash : null;
  const hostFilters = useMemo(() => {
    if (!shownDash) return null;
    const fixedNames = new Set(shownDash.fixed ?? []);
    // From their key, so the same filters as a new object tell the site nothing.
    return Object.fromEntries(Object.entries(JSON.parse(valuesKey) as FilterValues).filter(([k]) => !fixedNames.has(k.split('.')[0]!)));
  }, [shownDash, valuesKey]);
  const told = useRef(false);
  useEffect(() => {
    if (!embed || window.parent === window || !hostFilters) return;
    window.parent.postMessage({ type: told.current ? 'pt-embed-filters' : 'pt-embed-ready', filters: hostFilters }, '*');
    told.current = true;
  }, [embed, hostFilters]);
  useEffect(() => {
    if (!embed || window.parent === window || !shownDash) return;
    const fixedNames = new Set(shownDash.fixed ?? []);
    const settable = new Set((shownDash.doc.filters ?? []).map((f) => f.name).filter((n) => !fixedNames.has(n)));
    const listen = (e: MessageEvent) => {
      if (e.source !== window.parent || !e.data || e.data.type !== 'pt-embed-set-filters' || typeof e.data.filters !== 'object' || !e.data.filters) return;
      const updates: FilterValues = {};
      for (const [k, v] of Object.entries(e.data.filters as Record<string, unknown>)) {
        if (!settable.has(k.split('.')[0]!)) continue;
        if (typeof v === 'string') updates[k] = v.slice(0, 200);
        else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) updates[k] = v.slice(0, 100).map((x: string) => x.slice(0, 200));
      }
      if (Object.keys(updates).length) setValues((cur) => ({ ...cur, ...updates }));
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, [embed, shownDash]);

  const unlock = async (e: FormEvent) => {
    e.preventDefault();
    setUnlockError('');
    try {
      const r = await sharing.unlock(token, password);
      try {
        sessionStorage.setItem(KEY(token), r.key);
      } catch {
        // Without storage the key lasts until the page is reloaded.
      }
      setPassword('');
      setKey(r.key);
    } catch (err) {
      setUnlockError(errorText(err));
    }
  };

  /** What the page asks for: a download, a detail list, or (a click) filters and a tab. */
  const onRequest = (r: FrameRequest) => {
    if (!dash || typeof dash !== 'object' || !('doc' in dash)) return;
    answerFrameRequest(r, { doc: dash.doc, title: dash.title, locale: dash.locale, filterDeps: dash.filter_deps, values, activeTab }, { download: downloadCsv, drill: setDrill, setValues, setTab });
  };

  // With a password, the key goes in a header and the file is saved from memory: never in an address.
  const downloadCsv = (source: string) => {
    if (!page || !own(page.doc.data, source)) return;
    void (async () => {
      // CSV, or a format a plugin adds (Excel): asked only when there is more than CSV.
      const format = await chooseDataFormat(page.data_formats ?? [], page.doc.data?.[source]?.label ?? source);
      if (!format) return;
      const params = toParams(values);
      if (format.id !== 'csv') params.set('format', format.id);
      await downloadFile(dataPaths(base).csv(source, params), `${source}.${format.extension}`, key);
    })().catch((err: unknown) => {
      if (isApiError(err, 401)) locked(err);
      else setError(errorText(err));
    });
  };

  // Inside the app (another team's share), the app's bar and landmarks are around it; inside another site, nothing of the platform's.
  const wrap = fromTeam ? 'page wide team-share' : embed ? 'shared-page embed-page' : 'shared-page';
  const Main = fromTeam ? 'div' : 'main';
  // Inside the app, the app's own bar is above it.
  const header = fromTeam || embed || wall ? null : (
    <header className="shared-top">
      <span className="shared-brand">
        <StatzyMark className="shared-brand-mark" />
        <span>{t('app.name')}</span>
      </span>
      <LanguageSelect className="shared-lang" />
    </header>
  );

  if (dash === null) {
    return (
      <div className={wrap} ref={root}>
        {header}
        <p className="muted page">{t('app.loading')}</p>
      </div>
    );
  }
  if (typeof dash === 'object' && 'failed' in dash) {
    return (
      <div className={wrap} ref={root}>
        {header}
        <EmptyState>
          <ErrorText
            action={
              <button
                type="button"
                className="btn btn-small"
                onClick={() => {
                  setDash(null);
                  setAttempt((n) => n + 1);
                }}
              >
                <Icon icon={RefreshCw} />
                {t('common.retry')}
              </button>
            }
          >
            {dash.failed}
          </ErrorText>
        </EmptyState>
      </div>
    );
  }
  if (dash === 'token') {
    return (
      <div className={wrap} ref={root}>
        <EmptyState title={t('embed.token.title')}>
          <p>{t(signed ? 'embed.token.expired' : 'embed.token.body')}</p>
        </EmptyState>
      </div>
    );
  }
  if (dash === 'gone') {
    return (
      <div className={wrap} ref={root}>
        {header}
        <EmptyState title={t(fromTeam ? 'teamShare.gone.title' : 'shared.gone.title')}>
          <p>{t(fromTeam ? 'teamShare.gone.body' : 'shared.gone.body')}</p>
        </EmptyState>
      </div>
    );
  }
  if (dash === 'password') {
    return (
      <div className={wrap} ref={root}>
        {header}
        <form className="login-card shared-unlock" onSubmit={(e) => void unlock(e)}>
          <h1>{t('shared.password.title')}</h1>
          <p className="muted">{t('shared.password.body')}</p>
          <label className="field">
            <span>{t('shared.password.label')}</span>
            <input type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
          </label>
          <ErrorText small>{unlockError}</ErrorText>
          <button type="submit" className="btn btn-primary" disabled={!password}>
            {t('shared.password.open')}
          </button>
        </form>
      </div>
    );
  }

  // Filters the view's token fixes are not offered: they are not the viewer's to change.
  const fixed = new Set(dash.fixed ?? []);
  const offered = (dash.doc.filters ?? []).filter((f) => !fixed.has(f.name) && (!f.tabs || !activeTab || f.tabs.includes(activeTab)));

  return (
    <div className={wrap} ref={root}>
      {header}
      <Main>
        <section className={`dash-body${dash.doc.look?.width === 'fixed' ? ' is-fixed' : ''}`}>
          {wall && <PresentBar title={dash.title} dataAsOf={loading ? t('dash.loading') : data ? updatedText(data, dash.locale) : ''} locale={dash.locale} />}
          {(!embed || embed.title) && !wall && (
            <div className="dash-head">
              <h1>{dash.title}</h1>
              <p className="dash-meta">{t(fromTeam ? 'teamShare.meta' : 'shared.meta', { team: dash.team, when: relativeTime(dash.version.saved_at) })}</p>
              {dash.description && <Description text={dash.description} />}
            </div>
          )}
          {!wall && <TranslatedNote language={dash.language} preview={null} asWritten={asWritten} onAsWritten={setAsWritten} onStopPreview={() => undefined} />}

          <DashboardTabs tabs={tabs} active={activeTab} onChange={setTab} />

          {!wall && <LateNotice data={data} />}
          {(!embed || embed.filters) && !wall && (
            <FilterBar
              filters={offered}
              values={values}
              data={data}
              locale={dash.locale}
              onChange={setValues}
              deps={dash.filter_deps}
              sources={dash.doc.data}
              status={loading ? t('dash.loading') : data ? updatedText(data, dash.locale) : ''}
              loading={loading}
              onCsv={downloadCsv}
              onImage={
                dash.page
                  ? undefined
                  : () => {
                      setSnapshotting(true);
                      setCommand((c) => ({ seq: (c?.seq ?? 0) + 1, msg: { type: 'snapshot' } }));
                    }
              }
              imageBusy={snapshotting}
            />
          )}

          <ErrorText>{error}</ErrorText>
          {frameError && <ErrorText>{t('dash.frameError', { message: frameError })}</ErrorText>}
          <div className={frameWrapClass(loading, Boolean(data))} aria-busy={loading}>
            {/* New data over the old: a line moves along the top (the bar above says it in words). */}
            {loading && data && (
              <div className="frame-progress" aria-hidden="true">
                <span />
              </div>
            )}
            {dash.page ? (
              <PageFrame
                page={dash.page}
                state={pageState}
                onRequest={onRequest}
              />
            ) : (
              <DashboardFrame
              // A new script of the team's own components needs a new frame: its policy names the script's hash.
              key={`${dash.frame_plugins.join(',')}|${dash.frame_components?.sha256 ?? ''}`}
              plugins={dash.frame_plugins}
              components={dash.frame_components}
              embed={embed ? token.slice(0, 11) : undefined}
              payload={payload}
              onRequest={onRequest}
              selecting={false}
              editing={false}
              // An embedding link that tells its site what the viewer clicks: through the embed script, its onClick.
              onPointClick={
                embed && dash.clicks && window.parent !== window
                  ? (click) => window.parent.postMessage({ type: 'pt-embed-click', ...click }, '*')
                  : undefined
              }
              command={command}
              onError={setFrameError}
              onSnapshot={(url, reason) => {
                setSnapshotting(false);
                if (url) downloadDataUrl(url, exportName(dash.title, 'png'));
                else setError(reason || t('dash.export.imageFailed'));
              }}
            />
            )}
          </div>
          {drill && (
            <DrillPanel
              base={base}
              shareKey={key}
              formats={page?.data_formats}
              request={drill}
              label={own(dash.doc.drill, drill.name)?.label ?? drill.name}
              params={toParams(values)}
              locale={dash.locale}
              lang={dash.language?.translated}
              onClose={() => setDrill(null)}
            />
          )}
          {!embed && !wall && <p className="muted small shared-foot">{t(fromTeam ? 'teamShare.foot' : 'shared.foot', { team: dash.team })}</p>}
        </section>
      </Main>
    </div>
  );
}
