import { useEffect, useId, useState, type FormEvent } from 'react';
import { api, errorText, EVENT_KINDS, EVENT_LABEL_MAX, events as eventsApi, type Dashboard, type DashboardData, type EventKind, type FrameSelection, type SourceInfo } from '../api';
import { keptFor, t, type MessageKey } from '../i18n';
import { ErrorText, formatDay, useAction } from '../ui';
import { metricFigure, MetricStatusTag } from './metric-parts';
import { AreaSelect } from './CalendarPanel';

/**
 * What the person selected in the drawn dashboard and where it comes from:
 * the block, the data point, its data source and dataset, how fresh the data
 * is and, on request, the query. From here they can ask the assistant about it.
 */

const KINDS: Record<string, MessageKey> = {
  section: 'sel.kind.block',
  table: 'sel.kind.table',
  thead: 'sel.kind.table',
  tbody: 'sel.kind.table',
  tfoot: 'sel.kind.table',
  tr: 'sel.kind.row',
  td: 'sel.kind.cell',
  th: 'sel.kind.cell',
  h2: 'sel.kind.title',
  h3: 'sel.kind.title',
  h4: 'sel.kind.title',
  p: 'sel.kind.text',
  span: 'sel.kind.text',
  strong: 'sel.kind.text',
  em: 'sel.kind.text',
  b: 'sel.kind.text',
  i: 'sel.kind.text',
  small: 'sel.kind.text',
  mark: 'sel.kind.text',
  code: 'sel.kind.text',
  ul: 'sel.kind.list',
  ol: 'sel.kind.list',
  li: 'sel.kind.item',
  details: 'sel.kind.details',
  summary: 'sel.kind.title',
  'pt-kpi': 'sel.kind.kpi',
  'pt-bar-chart': 'sel.kind.barChart',
  'pt-line-chart': 'sel.kind.lineChart',
  'pt-table': 'sel.kind.table',
  'pt-tree': 'sel.kind.tree',
  'pt-combo-chart': 'sel.kind.comboChart',
  'pt-sparkline': 'sel.kind.sparkline',
  'pt-progress': 'sel.kind.progress',
  'pt-pivot': 'sel.kind.pivot',
  'pt-treemap': 'sel.kind.treemap',
  'pt-sankey': 'sel.kind.sankey',
  'pt-scatter': 'sel.kind.scatter',
  'pt-histogram': 'sel.kind.histogram',
  'pt-heatmap': 'sel.kind.heatmap',
  'pt-calendar': 'sel.kind.calendar',
  'pt-timeline': 'sel.kind.timeline',
  'pt-profile': 'sel.kind.profile',
  'pt-leaderboard': 'sel.kind.leaderboard',
  'pt-breakdown': 'sel.kind.breakdown',
  'pt-dumbbell': 'sel.kind.dumbbell',
  'pt-waterfall': 'sel.kind.waterfall',
  'pt-feed': 'sel.kind.feed',
  'pt-status': 'sel.kind.status',
  'pt-cohort': 'sel.kind.cohort',
  'pt-boxplot': 'sel.kind.boxplot',
  'pt-pace': 'sel.kind.pace',
  'pt-board': 'sel.kind.board',
  'pt-metric-list': 'sel.kind.metricList',
  'pt-diverging': 'sel.kind.diverging',
  'pt-abtest': 'sel.kind.abtest',
  'pt-month': 'sel.kind.month',
  'pt-image': 'sel.kind.image',
  a: 'sel.kind.link',
  'pt-map': 'sel.kind.map',
};

export function kindOf(tag: string): string {
  // The tag comes from the page: only the table's own names count ("constructor" is not one).
  const key = Object.hasOwn(KINDS, tag) ? KINDS[tag] : undefined;
  if (key) return t(key);
  return tag.startsWith('pt-') ? t('sel.kind.component') : t('sel.kind.element');
}

/** A short name for the selection, for the chip in the chat: what it is, what it shows and, for a data point, its column. */
export function selectionLabel(s: FrameSelection): string {
  const kind = s.point ? t('sel.kind.point') : kindOf(s.tag);
  const shown = s.text && s.text.length <= 40 ? s.text : '';
  const label = s.point?.label && s.point.label !== shown ? ` · ${s.point.label}` : '';
  return shown ? `${kind} «${shown}»${label}` : `${kind}${label || ` · ${s.block}`}`;
}

function show(value: unknown): string {
  if (value === null || value === undefined || value === '') return '–';
  return String(value);
}

function Values({ row }: { row: Record<string, unknown> }) {
  const entries = Object.entries(row);
  const shown = entries.slice(0, 8);
  return (
    <dl className="sel-values">
      {shown.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{show(v)}</dd>
        </div>
      ))}
      {entries.length > shown.length && <p className="muted small">{t('sel.moreValues', { n: entries.length - shown.length })}</p>}
    </dl>
  );
}

function Source({ dashboard, version, source, loadedAt }: { dashboard: Dashboard; version: 'draft' | 'published' | number; source: string; loadedAt: string | null }) {
  const [info, setInfo] = useState<SourceInfo | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const entry = dashboard.doc.data && Object.hasOwn(dashboard.doc.data, source) ? dashboard.doc.data[source] : undefined;
  useEffect(() => {
    setInfo(null);
    setOpen(false);
  }, [source]);
  const toggle = async () => {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (info) return;
    // Tried again: an earlier failure says nothing of this read.
    setError('');
    try {
      setInfo(await api.source(dashboard.name, source, version));
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <li className="sel-source">
      <strong>{entry?.label ?? source}</strong>
      <span className="muted small">
        {t('sel.dataset', { dataset: entry?.dataset ?? source })}
        {loadedAt ? ` · ${t('sel.loadedAt', { time: new Date(loadedAt).toLocaleTimeString(dashboard.locale, { hour: '2-digit', minute: '2-digit' }) })}` : ''}
      </span>
      <button type="button" className="btn btn-small btn-ghost sel-query-toggle" aria-expanded={open} onClick={() => void toggle()}>
        {open ? t('sel.hideQuery') : t('sel.showQuery')}
      </button>
      {open && (
        <div className="sel-query">
          <ErrorText small>{error}</ErrorText>
          {!info && !error && <p className="muted small">{t('app.loading')}</p>}
          {info?.certified && (
            <p className="small">
              <span className="tag good">{t('team.datasets.certified')}</span> {t('sel.certifiedBy', { who: info.certified_by ?? '–' })}
            </p>
          )}
          {info?.description && <p className="small">{info.description}</p>}
          {info && info.metrics.length > 0 && (
            <div className="sel-metrics stack-tight">
              <p className="small">{t('sel.metrics')}</p>
              <ul>
                {info.metrics.map((m) => (
                  <li key={m.name} className="small">
                    <strong>{m.title}</strong> <MetricStatusTag status={m.status} />
                    <span className="muted"> · {metricFigure({ ...m, dataset: info.dataset })}</span>
                    {m.definition && <span className="lt-sub">{m.definition}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {info && info.based_on.length > 0 && (
            <p className="small">
              {t('sel.basedOn')}{' '}
              {info.based_on.map((b, i) => (
                <span key={b.name}>
                  {i > 0 ? ', ' : ''}
                  <code>{b.name}</code>
                  {b.certified && <> <span className="tag good">{t('team.datasets.certified')}</span></>}
                </span>
              ))}
            </p>
          )}
          {info && <p className="muted small">{info.cache_seconds === 0 ? t('sel.live') : t('sel.kept', { time: keptFor(info.cache_seconds ?? 300) })}</p>}
          {info && Object.keys(info.params).length > 0 && (
            <p className="muted small">
              {t('sel.params')}{' '}
              {Object.entries(info.params)
                .map(([k, v]) => `${k} = ${typeof v === 'string' ? v : JSON.stringify(v)}`)
                .join(' · ')}
            </p>
          )}
          {info?.sql && <pre className="sel-sql">{info.sql}</pre>}
        </div>
      )}
    </li>
  );
}

/** The day a selected point of a chart stands for, by the component's x: YYYY-MM-DD; null when it is not a date. */
export function dayOfPoint(s: FrameSelection): string | null {
  const x = s.attributes['x'];
  const value = x && s.point?.row ? s.point.row[x] : undefined;
  const m = typeof value === 'string' ? /^(\d{4}-\d{2}-\d{2})(?:$|[T ])/.exec(value) : null;
  return m ? m[1]! : null;
}

/**
 * Writes on the team's calendar what happened on the day of a point: its charts mark it, and the assistant reads it.
 * On a dashboard of an area, for that area when the person notes its events (they may choose the whole team instead).
 */
function NoteDay({ day, area, onNoted }: { day: string; area: Dashboard['area']; onNoted: () => void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState<EventKind>('note');
  // Whether the person notes the events of the dashboard's area, and the area chosen (null: the whole team).
  const [inArea, setInArea] = useState(false);
  const [forArea, setForArea] = useState<string | null>(null);
  const [done, setDone] = useState('');
  const action = useAction();
  const start = () => {
    setOpen(true);
    if (!area) return;
    void eventsApi.list(day, day).then(
      (r) => {
        const mine = r.areas.some((a) => a.id === area.id);
        setInArea(mine);
        setForArea(mine ? area.id : null);
      },
      () => undefined,
    );
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    void action.run(async () => {
      const made = await eventsApi.create({ day, end_day: null, label: label.trim(), kind, area: forArea });
      setDone(t('sel.noted', { label: made.event.label, day: formatDay(day) }));
      setOpen(false);
      setLabel('');
      onNoted();
    });
  };
  if (!open) {
    return (
      <div className="stack-tight">
        <button type="button" className="btn btn-small" onClick={start}>
          {t('sel.noteDay', { day: formatDay(day) })}
        </button>
        {done && (
          <p className="small muted" role="status">
            {done}
          </p>
        )}
      </div>
    );
  }
  return (
    <form className="stack-tight sel-note" onSubmit={save} aria-labelledby={`${id}-title`}>
      <p id={`${id}-title`} className="small">
        {t('sel.noteDayTitle', { day: formatDay(day) })}
      </p>
      <label className="field">
        <span>{t('cal.label')}</span>
        <input required autoFocus maxLength={EVENT_LABEL_MAX} value={label} placeholder={t('cal.labelHint')} onChange={(e) => setLabel(e.target.value)} />
      </label>
      <label className="field">
        <span>{t('cal.kind')}</span>
        <select value={kind} onChange={(e) => setKind(e.target.value as EventKind)}>
          {EVENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`cal.kind.${k}` as MessageKey)}
            </option>
          ))}
        </select>
      </label>
      {area && inArea && <AreaSelect areas={[area]} value={forArea} onChange={setForArea} />}
      <ErrorText small>{action.error}</ErrorText>
      <div className="row">
        <button type="submit" className="btn btn-small btn-primary" disabled={action.busy || !label.trim()}>
          {t('cal.addGo')}
        </button>
        <button type="button" className="btn btn-small btn-ghost" onClick={() => setOpen(false)}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  );
}

/** A key figure that shows a change: one that compares with its previous period, or a trend. */
function changeOf(s: FrameSelection): boolean {
  return (s.tag === 'pt-kpi' && Boolean(s.attributes['compare'])) || s.tag === 'pt-sparkline';
}

/**
 * The question that explains a key figure's change: the figure, both periods as the page shows them, and a fixed
 * recipe (break it down by each choice the page filters by, look for the days it happened, read the calendar).
 */
function explainQuestion(s: FrameSelection, dashboard: Dashboard): string {
  const label = s.attributes['label'] || s.block;
  const filters = (dashboard.doc.filters ?? []).filter((f) => f.type === 'list').map((f) => f.label ?? f.name);
  return t('sel.explainQuestion', {
    figure: label,
    shown: s.text.replace(/\s+/g, ' ').trim().slice(0, 140),
    by: filters.length ? filters.join(', ') : t('sel.explainBy'),
  });
}

export function SelectionCard(props: {
  selection: FrameSelection;
  dashboard: Dashboard;
  data: DashboardData | null;
  canAsk: boolean;
  onAsk: () => void;
  /** Asks the assistant why a key figure moved: the question is written for the person, who sends it. */
  onExplain?: ((question: string) => void) | undefined;
  /** For those who write the team's calendar: called once a day of a chart was noted on it, to draw it again. */
  onNoteDay?: (() => void) | undefined;
  /** Comment on the block of the selection; absent where comments are not written (an earlier version). */
  onComment?: (() => void) | undefined;
  onClear: () => void;
  onPath: (depth: number) => void;
  /** Starts selecting again, from wherever the person is on the page. */
  onSelectAnother: () => void;
  /** Inside a panel that already names it: no title of its own. */
  embedded?: boolean;
}) {
  const { selection: s, dashboard } = props;
  const row = s.point?.row ?? [...s.rows].reverse().find((r): r is Record<string, unknown> => Boolean(r));
  const kind = s.point ? t('sel.kind.point') : kindOf(s.tag);
  return (
    <section className={`sel-card${props.embedded ? ' embedded' : ''}`} aria-label={t('sel.title')}>
      {!props.embedded && (
        <header className="sel-head">
          <strong>{t('sel.title')}</strong>
          <button type="button" className="btn btn-small btn-ghost" onClick={props.onClear} aria-label={t('sel.clear')}>
            ✕
          </button>
        </header>
      )}
      {s.path.length > 1 && (
        <nav className="sel-path" aria-label={t('sel.widen')}>
          {s.path.map((p, i) => (
            <button key={`${p.node}-${i}`} type="button" aria-current={p.current ? 'true' : undefined} onClick={() => props.onPath(i)}>
              {i === 0 ? t('sel.kind.block') : p.tag === 'point' ? t('sel.kind.point') : kindOf(p.tag)}
            </button>
          ))}
        </nav>
      )}
      <p className="sel-what">
        {t('sel.inBlock', { kind, block: s.block })}
        {s.point?.column && <span className="muted small"> · {t('sel.column', { column: s.point.column })}</span>}
      </p>
      {s.text && (
        <p className="sel-text" title={s.text}>
          «{s.text.length > 140 ? `${s.text.slice(0, 139)}…` : s.text}»
        </p>
      )}
      {row && (
        <>
          <p className="subhead">{t('sel.row')}</p>
          <Values row={row} />
        </>
      )}
      {props.onNoteDay && dayOfPoint(s) && <NoteDay key={dayOfPoint(s)!} day={dayOfPoint(s)!} area={props.dashboard.area} onNoted={props.onNoteDay} />}
      {s.sources.length > 0 ? (
        <>
          <p className="subhead">{t('sel.sources')}</p>
          <ul className="sel-sources">
            {s.sources.map((source) => (
              <Source
                key={source}
                dashboard={dashboard}
                version={dashboard.version.kind === 'history' ? dashboard.version.number : dashboard.version.kind}
                source={source}
                loadedAt={props.data?.loaded_at ?? null}
              />
            ))}
          </ul>
        </>
      ) : (
        <p className="muted small">{t('sel.noData')}</p>
      )}
      <div className="row">
        {props.canAsk && props.onExplain && changeOf(s) && (
          <button type="button" className="btn btn-primary btn-small" onClick={() => props.onExplain?.(explainQuestion(s, dashboard))}>
            {t('sel.explain')}
          </button>
        )}
        {props.canAsk && (
          <button type="button" className={`btn btn-small${props.onExplain && changeOf(s) ? '' : ' btn-primary'}`} onClick={props.onAsk}>
            {t('sel.ask')}
          </button>
        )}
        {props.onComment && (
          <button type="button" className="btn btn-small" onClick={props.onComment}>
            {t('sel.comment')}
          </button>
        )}
        <button type="button" className="btn btn-small" onClick={props.onSelectAnother}>
          {t('sel.another')}
        </button>
        {props.embedded && (
          <button type="button" className="btn btn-small btn-ghost" onClick={props.onClear}>
            {t('sel.clear')}
          </button>
        )}
      </div>
    </section>
  );
}
