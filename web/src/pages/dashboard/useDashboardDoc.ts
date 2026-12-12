import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorText, isApiError, type Dashboard } from '../../api';
import type { Language } from '../../i18n';
import { rememberDashboard } from '../../shell';

/**
 * The dashboard's page (document and version) as the server gives it. Once one
 * is on screen it is never taken away: another version, a new draft or a
 * reload soften it while the next one comes, so the frame and a running answer
 * of the assistant stay. Only a first read that the server answers "not found"
 * or "not yours" means there is no such dashboard ('missing').
 */
export function useDashboardDoc(o: {
  name: string;
  /** draft, an earlier version by number, or the published one (undefined). */
  version: string | undefined;
  team: string;
  /** In this language when the page has translations into it; null: as written. */
  lang?: Language | null | undefined;
  /** An editor previews the draft in `lang` (drafts are otherwise shown to them as written). */
  preview?: boolean | undefined;
  /** Each page read, before it is shown. */
  onRead: (d: Dashboard) => void;
}) {
  const { name, version, team } = o;
  const lang = o.lang ?? null;
  const preview = Boolean(o.preview);
  const [dash, setDash] = useState<Dashboard | null | 'missing'>(null);
  /** The page is being read again (another version, a new draft): what is on screen stays, softened. */
  const [loading, setLoading] = useState(false);
  /** Reading the page failed for a reason other than it not existing: said, with a way to try again. */
  const [error, setError] = useState('');
  const [reloads, setReloads] = useState(0);
  const hasDash = useRef(false);
  const onRead = useRef(o.onRead);
  onRead.current = o.onRead;

  useEffect(() => {
    let live = true;
    setLoading(true);
    api
      // The published page, as people read it, is a visit; a draft or an earlier version is work on it.
      .dashboard(name, version, { open: version === undefined, lang, preview })
      .then((d) => {
        if (!live) return;
        hasDash.current = true;
        onRead.current(d);
        setDash(d);
        setError('');
        rememberDashboard(team, name, d.title);
      })
      .catch((err: unknown) => {
        if (!live) return;
        if (!hasDash.current && (isApiError(err, 404) || isApiError(err, 403))) setDash('missing');
        else setError(errorText(err));
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [name, version, reloads, team, lang, preview]);

  /** Reads the page again, at the same address. */
  const reload = useCallback(() => setReloads((n) => n + 1), []);

  return { dash, loading, error, reload };
}
