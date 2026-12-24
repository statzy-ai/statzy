import { useId, useState, type FormEvent } from 'react';
import { CalendarClock, Mail, Sparkles, TriangleAlert, UserCog } from 'lucide-react';
import { admin, type RunsAs, type TeamScheduled } from '../api';
import { hasMessage, plural, relativeTime, t, type MessageKey } from '../i18n';
import { Link } from '../router';
import { Dialog, ErrorText, Icon, ListTable, KeptError, LoadFailed, PageLoading, SettingsSection, StaleNotice, useAction } from '../ui';
import { scheduleText } from './dashboard/SchedulePanel';
import { ON_OPEN, useQuery } from '../lib/query';

type Delivery = TeamScheduled['deliveries'][number];
type Investigation = TeamScheduled['investigations'][number];
type Extract = TeamScheduled['extracts'][number];
type RunAsKind = 'deliveries' | 'investigations' | 'extracts';

/** What is handed over: which one, its author, and who it runs as now. */
interface Handing {
  kind: RunAsKind;
  id: string;
  what: string;
  author: string | null;
  authorHere: boolean;
  runsAs: RunsAs | null;
  paused: boolean;
}

/** ", runs as …" after who set it, when a lead handed it over. */
const runsAsText = (runsAs: RunsAs | null) => (runsAs ? ` · ${t('scheduled.runsAs', { name: runsAs.name })}` : '');

/** How a scheduled thing last went, in words: its error by its code, or that it ran. */
function lastText(prefix: 'schedule' | 'inv', row: { last_status: string | null; last_error: string | null; last_run_at: string | null; failures: number }) {
  if (row.last_error) {
    const key = `${prefix}.error.${row.last_error}`;
    const said = hasMessage(key) ? t(key as MessageKey) : row.last_error;
    return row.failures > 1 ? `${said} ${t('scheduled.failures', { n: row.failures })}` : said;
  }
  return row.last_run_at ? t('scheduled.lastRan', { when: relativeTime(row.last_run_at) }) : t('scheduled.notYet');
}

/**
 * Everything a team has scheduled, for its leads: the deliveries and alerts of
 * its dashboards (to whom, how often, how the last went), the questions
 * scheduled for the analysis assistant (the question, never its answers) and
 * the extracts. A lead pauses, resumes or deletes any delivery or question.
 */
export function Scheduled({ team }: { team: string }) {
  const { data, error, reload } = useQuery(['admin', 'scheduled', team], () => admin.scheduled(team), ON_OPEN);
  const action = useAction();
  const [handing, setHanding] = useState<Handing | null>(null);
  if (!data) return error ? <LoadFailed error={error} retry={reload} /> : <PageLoading />;
  const handButton = (h: Handing) => (
    <button type="button" className="btn btn-small btn-ghost" disabled={action.busy} aria-label={`${t('scheduled.runAs.button')} ${h.what}`} onClick={() => setHanding(h)}>
      <Icon icon={UserCog} />
      {t('scheduled.runAs.button')}
    </button>
  );

  const pause = (kind: 'deliveries' | 'investigations', id: string, paused: boolean) =>
    void action.run(async () => {
      await admin.pauseScheduled(team, kind, id, paused);
      await reload();
    });
  const remove = (kind: 'deliveries' | 'investigations', id: string, what: string) => {
    void action.confirmRun(t('scheduled.deleteConfirm', { what }), { danger: true, confirm: t('common.delete') }, async () => {
      await admin.deleteScheduled(team, kind, id);
      await reload();
    });
  };
  const state = (row: { paused: boolean; last_error: string | null; failures: number }) =>
    row.paused ? (
      <span className="tag">{t('schedule.paused')}</span>
    ) : row.last_error && row.failures > 0 ? (
      <span className="small warn-text">
        <Icon icon={TriangleAlert} />
        {t('scheduled.failing')}
      </span>
    ) : null;
  const buttons = (kind: 'deliveries' | 'investigations', row: { id: string; paused: boolean }, what: string) => (
    <>
      <button type="button" className="btn btn-small btn-ghost" disabled={action.busy} onClick={() => pause(kind, row.id, !row.paused)}>
        {row.paused ? t('schedule.resume') : t('schedule.pause')}
      </button>
      <button type="button" className="btn btn-small btn-ghost btn-danger-quiet" disabled={action.busy} onClick={() => void remove(kind, row.id, what)}>
        {t('common.delete')}
      </button>
    </>
  );

  return (
    <>
      {/* A reload that fails after a pause or a delete: what shows may be out of date, and says so. */}
      {error && <StaleNotice error={error} retry={reload} />}
      <ErrorText>{action.error}</ErrorText>
      <SettingsSection wide title={plural(data.deliveries.length, 'scheduled.deliveries.one', 'scheduled.deliveries.other')} description={t('scheduled.deliveries.intro')}>
        {data.deliveries.length === 0 ? (
          <div className="set-row">
            <p className="muted">{t('scheduled.deliveries.none')}</p>
          </div>
        ) : (
          <ListTable
            label={t('scheduled.deliveries.title')}
            rows={data.deliveries}
            rowKey={(d: Delivery) => d.id}
            stackBelow={1000}
            columns={[
              {
                key: 'what',
                kind: 'name',
                width: 'minmax(200px, 1.4fr)',
                title: t('scheduled.col.what'),
                cell: (d: Delivery) => (
                  <>
                    <span className="lt-title">
                      <Icon icon={Mail} />
                      <Link href={`/d/${encodeURIComponent(d.dashboard)}`}>{d.title}</Link>
                      {d.kind === 'alert' && <span className="tag">{t('scheduled.alert')}</span>}
                      {state(d)}
                    </span>
                    <span className="lt-sub">
                      {d.personal ? t('scheduled.toThemselves', { name: d.by }) : t('scheduled.by', { name: d.by, n: d.recipients + d.outside })}
                      {runsAsText(d.runs_as)}
                    </span>
                  </>
                ),
              },
              { key: 'when', kind: 'text', width: 'minmax(0, 1fr)', title: t('scheduled.col.when'), cell: (d: Delivery) => scheduleText(d) },
              { key: 'last', kind: 'text', width: 'minmax(0, 1.3fr)', title: t('scheduled.col.last'), cell: (d: Delivery) => lastText('schedule', d) },
              {
                key: 'actions',
                kind: 'controls',
                width: 'max-content',
                title: t('common.actions'),
                quietTitle: true,
                cell: (d: Delivery) => (
                  <>
                    {/* Someone's own delivery stays theirs. */}
                    {!d.personal && handButton({ kind: 'deliveries', id: d.id, what: d.title, author: d.by, authorHere: d.author_here, runsAs: d.runs_as, paused: d.paused })}
                    {buttons('deliveries', d, d.title)}
                  </>
                ),
              },
            ]}
          />
        )}
      </SettingsSection>

      <SettingsSection wide title={plural(data.investigations.length, 'scheduled.investigations.one', 'scheduled.investigations.other')} description={t('scheduled.investigations.intro')}>
        {data.investigations.length === 0 ? (
          <div className="set-row">
            <p className="muted">{t('scheduled.investigations.none')}</p>
          </div>
        ) : (
          <ListTable
            label={t('scheduled.investigations.title')}
            rows={data.investigations}
            rowKey={(i: Investigation) => i.id}
            stackBelow={1000}
            columns={[
              {
                key: 'what',
                kind: 'name',
                width: 'minmax(200px, 1.6fr)',
                title: t('scheduled.col.what'),
                cell: (i: Investigation) => (
                  <>
                    <span className="lt-title">
                      <Icon icon={Sparkles} />
                      <span className="ellipsis">{i.question}</span>
                      {state(i)}
                    </span>
                    <span className="lt-sub">
                      {t('scheduled.by', { name: i.by, n: i.recipients })}
                      {runsAsText(i.runs_as)}
                    </span>
                  </>
                ),
              },
              { key: 'when', kind: 'text', width: 'minmax(0, 1fr)', title: t('scheduled.col.when'), cell: (i: Investigation) => scheduleText(i) },
              { key: 'last', kind: 'text', width: 'minmax(0, 1.3fr)', title: t('scheduled.col.last'), cell: (i: Investigation) => lastText('inv', i) },
              {
                key: 'actions',
                kind: 'controls',
                width: 'max-content',
                title: t('common.actions'),
                quietTitle: true,
                cell: (i: Investigation) => (
                  <>
                    {handButton({ kind: 'investigations', id: i.id, what: i.question.slice(0, 80), author: i.by, authorHere: i.author_here, runsAs: i.runs_as, paused: i.paused })}
                    {buttons('investigations', i, i.question.slice(0, 80))}
                  </>
                ),
              },
            ]}
          />
        )}
      </SettingsSection>

      <SettingsSection
        wide
        title={plural(data.extracts.length, 'scheduled.extracts.one', 'scheduled.extracts.other')}
        description={t('scheduled.extracts.intro')}
        action={
          <Link href={`/admin/t/${team}?tab=extracts`} className="btn btn-small">
            <Icon icon={CalendarClock} />
            {t('team.tab.extracts')}
          </Link>
        }
      >
        {data.extracts.length === 0 ? (
          <div className="set-row">
            <p className="muted">{t('scheduled.extracts.none')}</p>
          </div>
        ) : (
          <ListTable
            label={t('team.tab.extracts')}
            rows={data.extracts}
            rowKey={(e) => e.id}
            columns={[
              {
                key: 'table',
                kind: 'name',
                width: 'minmax(180px, 1fr)',
                title: t('scheduled.col.what'),
                cell: (e: Extract) => (
                  <>
                    <span className="lt-title">
                      <code>{e.table_name}</code>
                    </span>
                    {(e.by || e.runs_as) && (
                      <span className="lt-sub">
                        {e.by ? t('scheduled.setBy', { name: e.by }) : ''}
                        {e.by ? runsAsText(e.runs_as) : e.runs_as ? t('scheduled.runsAs', { name: e.runs_as.name }) : ''}
                      </span>
                    )}
                  </>
                ),
              },
              { key: 'dataset', kind: 'text', width: 'minmax(0, 1fr)', title: t('ext.dataset'), cell: (e) => e.dataset },
              {
                key: 'last',
                kind: 'text',
                width: 'minmax(0, 1.2fr)',
                title: t('scheduled.col.last'),
                cell: (e) =>
                  e.paused ? (
                    t('schedule.paused')
                  ) : e.last_status === 'failed' ? (
                    // Marked as a delivery that fails is, with why in the reader's language.
                    <span className="stack-tight">
                      <span className="small warn-text">
                        <Icon icon={TriangleAlert} />
                        {t('scheduled.failing')}
                      </span>
                      <span className="muted small"><KeptError message={e.last_error} code={e.last_error_code} params={e.last_error_params} /></span>
                    </span>
                  ) : e.last_run_at ? (
                    t('scheduled.lastRan', { when: relativeTime(e.last_run_at) })
                  ) : (
                    t('scheduled.notYet')
                  ),
              },
              {
                key: 'actions',
                kind: 'controls',
                width: 'max-content',
                title: t('common.actions'),
                quietTitle: true,
                cell: (e: Extract) => handButton({ kind: 'extracts', id: e.id, what: e.table_name, author: e.by, authorHere: e.author_here, runsAs: e.runs_as, paused: e.paused }),
              },
            ]}
          />
        )}
      </SettingsSection>
      {handing && (
        <RunAsDialog
          team={team}
          handing={handing}
          accounts={data.service_accounts}
          onClose={() => setHanding(null)}
          onSaved={async () => {
            setHanding(null);
            await reload();
          }}
        />
      )}
    </>
  );
}

/**
 * Who a delivery, a scheduled question or an extract runs as: its author, the lead, or one of the team's service
 * accounts. It reads the data with that member's role and areas, so the choice is the lead's, and in the log.
 */
function RunAsDialog({
  team,
  handing,
  accounts,
  onClose,
  onSaved,
}: {
  team: string;
  handing: Handing;
  accounts: TeamScheduled['service_accounts'];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const uid = useId();
  const action = useAction();
  // Who it runs as now: its author, a service account, or a person a lead handed it to (shown as it is).
  const initial = handing.runsAs === null ? 'author' : handing.runsAs.service ? handing.runsAs.id : 'current';
  const [choice, setChoice] = useState(initial);
  const save = (e: FormEvent) => {
    e.preventDefault();
    void action.run(async () => {
      await admin.setRunAs(team, handing.kind, handing.id, choice);
      await onSaved();
    });
  };
  return (
    <Dialog onClose={onClose} labelledBy={`${uid}-title`}>
      <form onSubmit={save}>
        <div className="modal-head">
          <h2 id={`${uid}-title`}>{t('scheduled.runAs.title', { what: handing.what })}</h2>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
        </div>
        <div className="modal-body stack">
          <ErrorText>{action.error}</ErrorText>
          <label className="field">
            <span>{t('scheduled.runAs.label')}</span>
            <select value={choice} aria-describedby={`${uid}-hint`} onChange={(e) => setChoice(e.target.value)}>
              {initial === 'current' && handing.runsAs && <option value="current">{t('scheduled.runAs.current', { name: handing.runsAs.name })}</option>}
              {handing.authorHere && handing.author && <option value="author">{t('scheduled.runAs.author', { name: handing.author })}</option>}
              <option value="me">{t('scheduled.runAs.me')}</option>
              {accounts.map((a) =>
                // A viewer cannot send a team's delivery: offered, but not to pick.
                handing.kind === 'deliveries' && a.role === 'viewer' ? (
                  <option key={a.id} value={a.id} disabled>
                    {t('scheduled.runAs.viewer', { name: a.name })}
                  </option>
                ) : (
                  <option key={a.id} value={a.id}>
                    {t('scheduled.runAs.service', { name: a.name })}
                  </option>
                ),
              )}
            </select>
          </label>
          <p id={`${uid}-hint`} className="muted small">
            {t('scheduled.runAs.hint')}
          </p>
          {handing.paused && <p className="muted small">{t('scheduled.runAs.paused')}</p>}
          <div className="row">
            <button type="submit" className="btn btn-primary" disabled={action.busy || choice === initial || choice === 'current'}>
              {t('scheduled.runAs.save')}
            </button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
