import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { api, errorText, type Dashboard, type DashboardData, type FilterValues } from '../../api';
import { toParams } from './filters';
import type { PageData } from './payload';

/** How long a filter waits for the next one before asking for data: picking several chips asks once. */
const DATA_DEBOUNCE = 250;

/** The longest live data waits to be read again after reads that failed, in seconds. */
const RETRY_MAX = 300;

/** The version a data request is for: draft, published, or an earlier one by number. */
export function versionQuery(dash: Dashboard): string {
  return dash.version.kind === 'history' ? String(dash.version.number) : dash.version.kind;
}

/** The version on screen, as data requests name it; its number changes with each new draft. */
export function shownVersionOf(dash: Dashboard | null): string {
  return dash ? `${versionQuery(dash)}:${dash.version.number}` : '';
}

/** Where a page's data comes from: a dashboard by name, or a share (a link, or another team's). */
export interface DataSource {
  /** Its data for a query: the filters and the tab, to which the source adds what it needs (a dashboard's version). */
  read: (params: URLSearchParams, signal?: AbortSignal) => Promise<DashboardData>;
  /** What else its data depends on (a link's unlock key): a new one reads again. */
  key?: string | undefined;
  /** A failed read the page answers itself (a link whose key expired asks for the password): not shown as an error. */
  handled?: (err: unknown) => boolean;
}

/**
 * The data of the page on screen, for its filters and its tab, from where it
 * comes: a dashboard, or a shared one. The first data comes at once; later ones
 * wait a moment for the next filter. Once the tab on screen has its data, the
 * other tabs load quietly: the server keeps their data for a few minutes, so
 * switching tabs does not wait again. Live data is read again by itself.
 */
export function usePageData(o: {
  page: { doc: { tabs?: { id: string }[] | undefined } } | null;
  /** The version on screen: its data is stamped with it, and a new one reads again. */
  shownVersion: string;
  values: FilterValues;
  activeTab: string | undefined;
  source: DataSource;
}) {
  const { page, shownVersion, values, activeTab } = o;
  const source = useRef(o.source);
  source.current = o.source;
  const sourceKey = o.source.key ?? '';
  const tabs = page ? (page.doc.tabs ?? []) : [];
  const fresh = useRef(false);
  const [data, setData] = useState<PageData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  // Seconds spent waiting for the data, shown after a moment.
  const [waited, setWaited] = useState(0);
  const prefetched = useRef(new Set<string>());
  /** Reads that failed in a row: live data waits longer before each new try. */
  const failures = useRef(0);
  const valuesKey = JSON.stringify(values);

  // The page and the filters are looked at when a read starts, not waited for: a page read again, or the same filters
  // as a new object, asks for nothing. The version on screen and the filters' key say when there is something to ask.
  const asking = useEffectEvent(() => (page ? { params: toParams(values), wait: data ? DATA_DEBOUNCE : 0 } : null));
  useEffect(() => {
    const ask = asking();
    if (!ask) return;
    const controller = new AbortController();
    const { params } = ask;
    if (activeTab) params.set('tab', activeTab);
    // A Refresh is used up when its request goes out, not before: a filter changed within the wait still reads fresh.
    if (fresh.current) params.set('fresh', '1');
    setLoading(true);
    setError('');
    const forVersion = shownVersion;
    const forTab = activeTab;
    const timer = setTimeout(
      () => {
        fresh.current = false;
        source.current
          .read(params, controller.signal)
          .then((d) => {
            // The frame shows the tab its data belongs to, so switching never draws a tab without its data.
            if (controller.signal.aborted) return;
            failures.current = 0;
            setData({ ...d, tab: forTab, version: forVersion });
          })
          .catch((err: unknown) => {
            if (controller.signal.aborted || source.current.handled?.(err)) return;
            failures.current += 1;
            setError(errorText(err));
          })
          .finally(() => {
            if (!controller.signal.aborted) setLoading(false);
          });
      },
      ask.wait,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [shownVersion, valuesKey, reload, activeTab, sourceKey]);

  useEffect(() => {
    if (!loading) {
      setWaited(0);
      return;
    }
    const started = Date.now();
    const timer = setInterval(() => setWaited(Math.floor((Date.now() - started) / 1000)), 500);
    return () => clearInterval(timer);
  }, [loading]);

  const readOthers = useEffectEvent(() => {
    for (const tab of tabs) {
      if (tab.id === activeTab) continue;
      const params = toParams(values);
      params.set('tab', tab.id);
      // The version on screen is part of it: a new draft may change what other tabs read.
      const key = `${shownVersion}|${sourceKey}|${params.toString()}`;
      if (prefetched.current.has(key)) continue;
      prefetched.current.add(key);
      void source.current.read(params).catch(() => prefetched.current.delete(key));
    }
  });
  // Once per data that arrives: the filters and the tab it was read for are part of it.
  const others = tabs.length > 1;
  useEffect(() => {
    if (loading || !data || !others) return;
    const timer = setTimeout(() => readOthers(), 1500);
    return () => clearTimeout(timer);
  }, [loading, data, others]);

  // Live data (kept a minute or less on the server) is read again by itself, while the page is on screen:
  // from the server's cache, so many people looking at once ask the database (or the application) once.
  // A read that failed is tried again, each time waiting twice as long, up to five minutes.
  const every = data?.refresh_seconds ?? null;
  useEffect(() => {
    if (!every || loading) return;
    const wait = error ? Math.min(every * 2 ** failures.current, RETRY_MAX) : every;
    const timer = setTimeout(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') setReload((n) => n + 1);
    }, wait * 1000);
    return () => clearTimeout(timer);
  }, [every, loading, error, data]);
  // A page hidden while it was due is read again as soon as it shows.
  useEffect(() => {
    if (!every) return;
    const back = () => {
      if (document.visibilityState === 'visible' && data && Date.now() - new Date(data.loaded_at).getTime() > every * 1000) setReload((n) => n + 1);
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [every, data]);

  /** Reads the data again, through the server's cache: a presented page every few minutes. */
  const reread = () => setReload((n) => n + 1);

  /** Reads the data again, skipping the server's cache. */
  const refresh = () => {
    fresh.current = true;
    setReload((n) => n + 1);
  };

  return { data, loading, error, setError, waited, refresh, reread, shownVersion };
}

/** A dashboard's data, by its name, for the version on screen (see usePageData). */
export function useDashboardData(o: { name: string; dash: Dashboard | null; values: FilterValues; activeTab: string | undefined }) {
  const { name, dash, values } = o;
  const version = dash ? versionQuery(dash) : '';
  const read = usePageData({
    page: dash,
    shownVersion: shownVersionOf(dash),
    values,
    activeTab: o.activeTab,
    source: {
      read: (params, signal) => {
        params.set('version', version);
        return api.data(name, params, signal);
      },
    },
  });

  /** Query for requests about the data on screen (downloads, detail lists): the filters as people see them, and the version. */
  const params = () => {
    const out = toParams(values);
    if (dash) out.set('version', version);
    return out;
  };

  return { ...read, params };
}
