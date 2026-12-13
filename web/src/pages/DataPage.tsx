import { useState } from 'react';
import { BadgeCheck, CalendarDays, Clock, Columns3, Database, FileSpreadsheet, Plug, Plus, Search, ShieldAlert, Sigma } from 'lucide-react';
import { api, installationExtras } from '../api';
import { CONNECTION_KIND_NAMES } from '../../../src/shared/connection-kind';
import { localized, plural, t, type MessageKey } from '../i18n';
import { Link, useLocation } from '../router';
import { useTabTitle } from '../tabs';
import { Icon, ListTable, LoadFailed, PageLoading, SettingsSection, useLoad } from '../ui';
import { CalendarPanel } from './CalendarPanel';
import { MetricsPanel } from './MetricsPanel';
import { FilesPanel } from './FilesPanel';

const TABS = ['datasets', 'metrics', 'connections', 'files', 'calendar'] as const;
type Tab = (typeof TABS)[number];
const ICONS = { datasets: Database, metrics: Sigma, connections: Plug, files: FileSpreadsheet, calendar: CalendarDays } as const;

/** A connection's kind in words: a database by its name, imported files and a plugin's kind as the rest of the app says them. */
function kindName(kind: string): string {
  if (kind === 'files') return t('team.conn.files');
  const added = installationExtras().kinds.find((k) => k.kind === kind);
  return (CONNECTION_KIND_NAMES as Record<string, string | undefined>)[kind] ?? (added ? localized(added, 'title') : kind);
}

/**
 * Where the team's data comes from, in one place for everyone in it: its
 * datasets (certified first), the metrics it agreed on, the connections they read, the files the team
 * imported, and its calendar of what happened on which days. Editors and leads write and fix datasets by hand from here;
 * changing connections stays in the team's settings, for its leads. The lists are tables as wide as the
 * page, as in settings.
 */
export function DataPage() {
  const { query } = useLocation();
  const tab: Tab = (TABS as readonly string[]).includes(query.get('tab') ?? '') ? (query.get('tab') as Tab) : 'datasets';
  // The page is drawn again for another team (its key), so it reads once.
  const { data, error, reload } = useLoad(() => api.teamData(), []);
  // Datasets by their name, description or a table they read: what a change to a table reaches.
  const [find, setFind] = useState('');
  const needle = find.trim().toLowerCase();
  // A table as the database writes it (schema."Orders") is found by its own name.
  const table = needle.split('.').at(-1)!.replace(/["`[\]]/g, '');
  const shown = (data?.datasets ?? []).filter(
    (d) => !needle || d.name.toLowerCase().includes(needle) || d.description.toLowerCase().includes(needle) || (!!table && (d.tables ?? []).some((x) => x.includes(table))),
  );
  useTabTitle(`${t('nav.data')} · ${t(`data.tab.${tab}` as MessageKey)}`);
  const manage = (where: 'datasets' | 'connections') =>
    data?.can_manage ? (
      <Link href={`/admin/t/${data.team}?tab=${where}`} className="btn btn-small">
        {t('data.manage')}
      </Link>
    ) : undefined;

  return (
    <section className="page wide">
      <div className="page-head">
        <div>
          <h1>{t('nav.data')}</h1>
          <p className="muted">{t('data.subtitle')}</p>
        </div>
      </div>
      <nav className="tabs data-tabs" aria-label={t('nav.data')}>
        {TABS.map((key) => (
          <Link key={key} href={key === 'datasets' ? '/data' : `/data?tab=${key}`} className="tab-link" aria-current={tab === key ? 'page' : undefined}>
            <Icon icon={ICONS[key]} />
            {t(`data.tab.${key}` as MessageKey)}
          </Link>
        ))}
      </nav>
      {/* The datasets and connections read the team's data; the other tabs read their own. */}
      {tab === 'files' ? (
        <div className="panel">
          <FilesPanel sample />
        </div>
      ) : tab === 'calendar' ? (
        <CalendarPanel />
      ) : tab === 'metrics' ? (
        <MetricsPanel />
      ) : !data ? (
        error ? <LoadFailed error={error} retry={reload} /> : <PageLoading />
      ) : tab === 'datasets' ? (
        <SettingsSection
          wide
          title={plural(data.datasets.length, 'team.datasets.total.one', 'team.datasets.total.other')}
          description={t('data.datasets.intro')}
          action={
            data.can_edit || data.can_manage ? (
              <>
                {data.can_edit && (
                  <Link href="/data/dataset" className="btn btn-small btn-primary">
                    <Icon icon={Plus} />
                    {t('data.datasets.new')}
                  </Link>
                )}
                {manage('datasets')}
              </>
            ) : undefined
          }
        >
          {data.datasets.length === 0 ? (
            <div className="set-row">
              <p className="muted">{t('data.datasets.none')}</p>
            </div>
          ) : (
            <>
              <div className="data-find">
                <label className="search-field">
                  <Icon icon={Search} />
                  <span className="sr-only">{t('data.datasets.find')}</span>
                  <input type="search" value={find} placeholder={t('data.datasets.find')} onChange={(e) => setFind(e.target.value)} />
                </label>
                {needle && (
                  <span className="muted small" role="status">
                    {shown.length ? plural(shown.length, 'data.datasets.found.one', 'data.datasets.found.other') : t('data.datasets.foundNone')}
                  </span>
                )}
              </div>
              <ListTable
                label={t('data.tab.datasets')}
                rows={shown}
                rowKey={(d) => d.name}
                columns={[
                  {
                    key: 'name',
                    kind: 'name',
                    width: 'minmax(220px, 1.6fr)',
                    title: t('ext.dataset'),
                    cell: (d) => (
                      <>
                        <span className="lt-title">
                          <code>{d.name}</code>
                          {d.certified && (
                            <span className="tag good">
                              <Icon icon={BadgeCheck} />
                              {t('data.certified')}
                            </span>
                          )}
                          {d.freshness && (
                            <span className="tag warn" title={t(`fresh.tag.${d.freshness}.title` as MessageKey)}>
                              <Icon icon={Clock} />
                              {t(`fresh.tag.${d.freshness}` as MessageKey)}
                            </span>
                          )}
                          {d.columns_check && (
                            <span className="tag warn" title={t(d.columns_check === 'failed' ? 'schema.tag.failed.title' : 'schema.tag.changed.title')}>
                              <Icon icon={Columns3} />
                              {t(d.columns_check === 'failed' ? 'schema.tag.failed' : 'schema.tag.changed')}
                            </span>
                          )}
                          {d.checks && (
                            <span className="tag warn" title={t(d.checks === 'error' ? 'checks.tag.error.title' : 'checks.tag.failed.title')}>
                              <Icon icon={ShieldAlert} />
                              {t(d.checks === 'error' ? 'checks.tag.error' : 'checks.tag.failed')}
                            </span>
                          )}
                        </span>
                        {d.description && <span className="lt-sub">{d.description}</span>}
                      </>
                    ),
                  },
                  { key: 'connection', kind: 'text', width: 'minmax(0, 0.6fr)', title: t('data.col.connection'), cell: (d) => d.connection },
                  { key: 'filters', kind: 'text', width: 'minmax(0, 1fr)', title: t('data.col.filters'), cell: (d) => d.parameters.join(', ') || null },
                  { key: 'builtOn', kind: 'text', width: 'minmax(0, 0.8fr)', title: t('data.col.builtOn'), cell: (d) => d.built_on?.join(', ') || null },
                  { key: 'tables', kind: 'text', width: 'minmax(0, 0.8fr)', title: t('data.col.tables'), cell: (d) => d.tables?.join(', ') || null },
                  {
                    key: 'open',
                    kind: 'controls',
                    width: 'max-content',
                    title: t('common.actions'),
                    quietTitle: true,
                    cell: (d) => (
                      <Link href={`/data/dataset/${encodeURIComponent(d.name)}`} className="btn btn-small btn-ghost" aria-label={`${t(data.can_edit ? 'data.datasets.edit' : 'data.datasets.view')} ${d.name}`}>
                        {t(data.can_edit ? 'data.datasets.edit' : 'data.datasets.view')}
                      </Link>
                    ),
                  },
                ]}
              />
            </>
          )}
        </SettingsSection>
      ) : (
        <SettingsSection
          wide
          title={plural(data.connections.length, 'sec.conn.one', 'sec.conn.other')}
          description={t('data.connections.intro')}
          action={manage('connections')}
        >
          {data.connections.length === 0 ? (
            <div className="set-row">
              <p className="muted">{t('data.connections.none')}</p>
            </div>
          ) : (
            <ListTable
              label={t('data.tab.connections')}
              rows={data.connections}
              rowKey={(c) => c.name}
              columns={[
                {
                  key: 'name',
                  kind: 'name',
                  width: 'minmax(200px, 1fr)',
                  title: t('data.col.connection'),
                  cell: (c) => (
                    <span className="lt-title">
                      <strong>{c.name}</strong>
                      <span className="tag">{kindName(c.kind)}</span>
                    </span>
                  ),
                },
                { key: 'databases', kind: 'text', width: 'minmax(0, 2fr)', title: t('data.col.databases'), cell: (c) => c.databases.join(', ') || null },
              ]}
            />
          )}
        </SettingsSection>
      )}
    </section>
  );
}
