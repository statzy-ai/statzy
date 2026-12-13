import { useEffect, useState, type FormEvent } from 'react';
import { Bookmark, Trash2, Users, UserX } from 'lucide-react';
import { errorText, views as viewsApi, type FilterValues, type SavedView } from '../../api';
import { t } from '../../i18n';
import { confirmAction, ErrorText, Icon, Popover } from '../../ui';
import { filterValuesFrom } from './filters';

/** What applying a view does: the page's filters and tab as the view keeps them. */
export interface ViewChoice {
  values: FilterValues;
  tab: string | null;
}

/** The filters and tab a view keeps (its query, as the address writes them). */
export const choiceOf = (query: string): ViewChoice => {
  const params = new URLSearchParams(query);
  return { values: filterValuesFrom(params), tab: params.get('tab') };
};

/**
 * The views of a dashboard beside its filters: the person's own and those an
 * editor shared, each applied with a click; the filters on screen saved under
 * a name, one view opened by default (the dashboard applies it as it opens,
 * from what it reads with the page).
 */
export function ViewsMenu(props: {
  name: string;
  /** The filters and tab on screen, as the address keeps them. */
  current: string;
  canShare: boolean;
  onApply: (choice: ViewChoice) => void;
}) {
  const [list, setList] = useState<SavedView[] | null>(null);
  const [error, setError] = useState('');
  const [viewName, setViewName] = useState('');
  const [asDefault, setAsDefault] = useState(false);
  const [shared, setShared] = useState(false);
  const [busy, setBusy] = useState(false);
  const { name, onApply } = props;

  const load = () =>
    viewsApi.list(name).then(
      (r) => setList(r.views),
      (err: unknown) => setError(errorText(err)),
    );
  useEffect(() => {
    let live = true;
    viewsApi.list(name).then(
      (r) => live && setList(r.views),
      (err: unknown) => {
        if (!live) return;
        setList([]);
        setError(errorText(err));
      },
    );
    return () => {
      live = false;
    };
  }, [name]);

  const run = (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    action()
      .then(load)
      .catch((err: unknown) => setError(errorText(err)))
      .finally(() => setBusy(false));
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    const label = viewName.trim();
    if (!label) return;
    run(async () => {
      // A view of theirs with that name is replaced: asked first.
      if ((list ?? []).some((v) => v.mine && v.name === label) && !(await confirmAction(t('views.replaceConfirm', { name: label }), { confirm: t('views.replace') }))) return;
      await viewsApi.save(name, { name: label, query: props.current, default: asDefault, ...(props.canShare ? { shared } : {}) });
      setViewName('');
      setAsDefault(false);
      setShared(false);
    });
  };

  const mine = list?.filter((v) => v.mine) ?? [];
  const others = list?.filter((v) => !v.mine) ?? [];
  const row = (v: SavedView, close: () => void) => (
    <li key={v.id} className="views-row">
      <button
        type="button"
        className="views-apply"
        aria-current={v.query === props.current ? 'true' : undefined}
        onClick={() => {
          onApply(choiceOf(v.query));
          close();
        }}
      >
        <span className="ellipsis">{v.name}</span>
        {v.is_default && <span className="tag">{t('views.default')}</span>}
        {v.shared && (
          <span className="muted small views-shared" title={v.mine ? t('views.sharedByYou') : t('views.sharedBy', { name: v.owner })}>
            <Icon icon={Users} />
            {!v.mine && v.owner}
          </span>
        )}
      </button>
      {v.mine && (
        <span className="views-actions">
          <label className="views-check" title={t('views.openByDefault')}>
            <input type="checkbox" checked={v.is_default} disabled={busy} onChange={(e) => run(() => viewsApi.update(name, v.id, { default: e.target.checked }))} aria-label={t('views.defaultOf', { name: v.name })} />
          </label>
          {props.canShare && (
            <label className="views-check" title={t('views.shareWithAll')}>
              <input type="checkbox" checked={v.shared} disabled={busy} onChange={(e) => run(() => viewsApi.update(name, v.id, { shared: e.target.checked }))} aria-label={t('views.shareOf', { name: v.name })} />
            </label>
          )}
          <button type="button" className="btn btn-icon btn-ghost btn-small" disabled={busy} aria-label={t('views.delete', { name: v.name })} onClick={() => run(() => viewsApi.remove(name, v.id))}>
            <Icon icon={Trash2} />
          </button>
        </span>
      )}
      {/* An editor stops sharing someone else's view: its owner may no longer edit the dashboard. */}
      {!v.mine && v.shared && props.canShare && (
        <span className="views-actions">
          <button type="button" className="btn btn-icon btn-ghost btn-small" disabled={busy} aria-label={t('views.unshareOf', { name: v.name, owner: v.owner })} title={t('views.unshareOf', { name: v.name, owner: v.owner })} onClick={() => run(() => viewsApi.update(name, v.id, { shared: false }))}>
            <Icon icon={UserX} />
          </button>
        </span>
      )}
    </li>
  );

  return (
    <Popover
      label={
        <>
          <Icon icon={Bookmark} />
          <span className="btn-label">{t('views.button')}</span>
        </>
      }
      title={t('views.button')}
      ariaLabel={null}
      className="btn btn-ghost views-menu"
      panelClass="views-panel"
      role="dialog"
      align="end"
    >
      {(close) => (
        <div className="views-body">
          {list === null && <p className="muted small">{t('app.loading')}</p>}
          {list && list.length === 0 && !error && <p className="muted small">{t('views.none')}</p>}
          {mine.length > 0 && (
            <section aria-label={t('views.mine')}>
              <p className="nav-label">{t('views.mine')}</p>
              <ul className="views-list">{mine.map((v) => row(v, close))}</ul>
            </section>
          )}
          {others.length > 0 && (
            <section aria-label={t('views.shared')}>
              <p className="nav-label">{t('views.shared')}</p>
              <ul className="views-list">{others.map((v) => row(v, close))}</ul>
            </section>
          )}
          <form className="views-save" onSubmit={save}>
            <label className="field">
              <span>{t('views.saveAs')}</span>
              <input value={viewName} maxLength={80} placeholder={t('views.namePlaceholder')} onChange={(e) => setViewName(e.target.value)} />
            </label>
            <label className="views-option">
              <input type="checkbox" checked={asDefault} onChange={(e) => setAsDefault(e.target.checked)} />
              {t('views.openByDefault')}
            </label>
            {props.canShare && (
              <label className="views-option">
                <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
                {t('views.shareWithAll')}
              </label>
            )}
            <button type="submit" className="btn btn-small btn-primary" disabled={busy || !viewName.trim()}>
              {t('views.save')}
            </button>
          </form>
          <ErrorText small>{error}</ErrorText>
        </div>
      )}
    </Popover>
  );
}
