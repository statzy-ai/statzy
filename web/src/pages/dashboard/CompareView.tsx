import { useEffect, useState } from 'react';
import { api, dashboardBase, dataPaths, downloadFile, errorText, type BlockChanges, type Dashboard, type DashboardComparison, type FilterValues } from '../../api';
import { relativeTime, t } from '../../i18n';
import { Link } from '../../router';
import { useTabTitle } from '../../tabs';
import { EmptyState, ErrorText } from '../../ui';
import { exportName } from '../exportPage';
import { DashboardFrame } from './frame';
import { dataValues, FilterBar, parameterValues, toParams, updatedText } from './filters';
import { frameWrapClass, own, useFramePayload } from './payload';
import { useDashboardData } from './useDashboardData';
import { useDashboardDoc } from './useDashboardDoc';
import { ChoiceGroup } from '../../choices';

/**
 * Two versions of a dashboard side by side, with the same filters and tab: by
 * default the one published and the draft, so an editor sees what publishing
 * would change before doing it. The blocks that differ are outlined in both
 * (in the older one what changed or went, in the newer one what changed or
 * came), and a line above says it in words. Nothing can be changed here; each
 * side reads its own data, as its version asks for it.
 */
export function CompareView(props: {
  name: string;
  team: string;
  theme: 'light' | 'dark';
  /** The newer version: draft, or a number. */
  to: string;
  /** The older one by number; left out, the one published. */
  from: number | null;
}) {
  const { name, team, theme } = props;
  const before = useDashboardDoc({ name, version: props.from ? String(props.from) : 'published', team, onRead: () => undefined });
  const after = useDashboardDoc({ name, version: props.to, team, onRead: () => undefined });
  const older = before.dash && before.dash !== 'missing' ? before.dash : null;
  const newer = after.dash && after.dash !== 'missing' ? after.dash : null;

  const [comparison, setComparison] = useState<DashboardComparison | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api.compareVersions(name, props.from ?? undefined, props.to === 'draft' ? undefined : Number(props.to)).then(
      (c) => live && setComparison(c),
      (err: unknown) => live && setError(errorText(err)),
    );
    return () => {
      live = false;
    };
  }, [name, props.from, props.to]);

  // The same filters on both sides, as the newer version offers them; the tab too, where the older one has it.
  const [values, setValues] = useState<FilterValues>({});
  const tabs = newer?.doc.tabs ?? [];
  const [tab, setTab] = useState('');
  const activeTab = tab || tabs[0]?.id || undefined;
  const tabOf = (d: Dashboard | null) => {
    const its = d?.doc.tabs ?? [];
    return its.some((x) => x.id === activeTab) ? activeTab : its[0]?.id;
  };
  const left = useDashboardData({ name, dash: older, values: dataValues(values, older?.doc.filters), activeTab: tabOf(older) });
  const right = useDashboardData({ name, dash: newer, values: dataValues(values, newer?.doc.filters), activeTab: tabOf(newer) });
  const changes = comparison?.changes;
  const leftPayload = useFramePayload(older, left.data, {
    theme,
    loading: left.loading,
    tab: tabOf(older),
    version: left.shownVersion,
    highlight: changes ? [...changes.changed, ...changes.removed] : undefined,
    highlightAs: 'differs',
    parameters: parameterValues(values, older?.doc.filters),
  });
  const rightPayload = useFramePayload(newer, right.data, {
    theme,
    loading: right.loading,
    tab: tabOf(newer),
    version: right.shownVersion,
    highlight: changes ? [...changes.added, ...changes.changed] : undefined,
    highlightAs: 'differs',
    parameters: parameterValues(values, newer?.doc.filters),
  });
  useTabTitle(newer ? t('compare.tabTitle', { title: newer.title }) : null);

  const back = `/d/${encodeURIComponent(name)}${props.to === 'draft' ? '?version=draft' : `?version=${props.to}`}`;
  if (before.dash === 'missing' || after.dash === 'missing') {
    return (
      <div className="page">
        <EmptyState
          level={1}
          title={t('compare.missing')}
          actions={
            <Link className="btn" href={`/d/${encodeURIComponent(name)}`}>
              {t('compare.back')}
            </Link>
          }
        />
      </div>
    );
  }

  /** Each side's data as CSV, as the newer version reads it: the filters bar's downloads. */
  const download = (source: string) => {
    if (!newer || !own(newer.doc.data, source)) return;
    const params = toParams(values);
    params.set('version', newer.version.kind === 'history' ? String(newer.version.number) : newer.version.kind);
    void downloadFile(dataPaths(dashboardBase(name)).csv(source, params), exportName(source, 'csv')).catch((err: unknown) => setError(errorText(err)));
  };
  const filters = (newer?.doc.filters ?? []).filter((f) => !f.tabs || !activeTab || f.tabs.includes(activeTab));

  return (
    <section className="dash-body compare" aria-busy={!older || !newer}>
      <div className="dash-head">
        <Link className="small" href={back}>
          {t('compare.back')}
        </Link>
        <h1>{t('compare.title', { title: newer?.title ?? older?.title ?? name })}</h1>
        <p className="dash-meta">{t('compare.meta')}</p>
      </div>
      <ErrorText>{error || before.error || after.error}</ErrorText>
      {changes && <ChangeLine changes={changes} />}

      {tabs.length > 1 && (
        <ChoiceGroup kind="tab" className="tabs dash-tabs" label={t('dash.tabs')} value={activeTab} values={tabs.map((x) => x.id)} onChange={setTab}>
          {(item) =>
            tabs.map((x) => (
              <button key={x.id} {...item(x.id)}>
                {x.label}
              </button>
            ))
          }
        </ChoiceGroup>
      )}
      {newer && (
        <FilterBar
          filters={filters}
          values={values}
          data={right.data}
          locale={newer.locale}
          onChange={setValues}
          deps={newer.filter_deps}
          sources={newer.doc.data}
          status={left.loading || right.loading ? t('dash.loading') : right.data ? updatedText(right.data, newer.locale) : ''}
          loading={left.loading || right.loading}
          onCsv={download}
          imageBusy={false}
        />
      )}

      <div className="compare-grid">
        {[
          { dash: older, data: left, payload: leftPayload, side: 'before' },
          { dash: newer, data: right, payload: rightPayload, side: 'after' },
        ].map(({ dash, data, payload, side }) => (
          <section key={side} className="compare-side" aria-label={dash ? versionLabel(dash) : t('app.loading')}>
            <header className="compare-side-head">
              <strong>{dash ? versionLabel(dash) : t('app.loading')}</strong>
              {dash && (
                <span className="muted small">
                  {dash.version.author ?? '–'} · {relativeTime(dash.version.saved_at)}
                </span>
              )}
            </header>
            <ErrorText small>{data.error}</ErrorText>
            {dash?.doc.page ? (
              // A page made outside the platform draws itself: its blocks cannot be compared.
              <p className="muted small">{t('compare.outside')}</p>
            ) : (
              <div className={frameWrapClass(data.loading, Boolean(data.data))} aria-busy={data.loading}>
                {dash && (
                  <DashboardFrame
                    key={`${dash.frame_plugins.join(',')}|${dash.frame_components?.sha256 ?? ''}`}
                    plugins={dash.frame_plugins}
                    components={dash.frame_components}
                    payload={payload}
                    // Nothing on either side acts: drills, links and filters by click are for the dashboard itself.
                    onRequest={() => undefined}
                    selecting={false}
                    editing={false}
                    command={null}
                  />
                )}
              </div>
            )}
          </section>
        ))}
      </div>
    </section>
  );
}

/** Published, the draft or an earlier version, with its number. */
function versionLabel(d: Dashboard): string {
  const n = d.version.number;
  return d.version.kind === 'published' ? t('compare.published', { n }) : d.version.kind === 'draft' ? t('compare.draft', { n }) : t('hist.version', { n });
}

/** What differs, in words: the blocks by name, then filters and data, the order, the look and the translations. */
function ChangeLine({ changes: c }: { changes: BlockChanges }) {
  const parts = [
    ...(c.changed.length ? [t('compare.changed', { blocks: c.changed.join(', ') })] : []),
    ...(c.added.length ? [t('compare.added', { blocks: c.added.join(', ') })] : []),
    ...(c.removed.length ? [t('compare.removed', { blocks: c.removed.join(', ') })] : []),
    ...(c.moved ? [t('hist.moved')] : []),
    ...(c.settings ? [t('hist.settings')] : []),
    ...(c.look ? [t('hist.look')] : []),
    ...(c.texts ? [t('hist.texts')] : []),
  ];
  return (
    <div className="compare-changes" role="status">
      {parts.length ? (
        <>
          <p className="small">{parts.join(' · ')}</p>
          {c.changed.length + c.added.length + c.removed.length > 0 && <p className="muted small">{t('compare.outlined')}</p>}
        </>
      ) : (
        <p className="small">{t('compare.same')}</p>
      )}
    </div>
  );
}
