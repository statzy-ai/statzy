import { useEffect, useState, useId } from 'react';
import { admin, type MonthlyChecks, type TeamEvalRun } from '../api';
import { formatDate, formatUsd, ErrorText, Icon, LoadFailed, SettingRow, SettingsSection, Switch, useAction, useLoad, WarnTag } from '../ui';
import { currentLanguage, plural, t } from '../i18n';
import { TriangleAlert } from 'lucide-react';
import { Link } from '../router';
import { pageChatHref } from './chat/links';

/** A share as the reader's language writes a whole percent ("80 %" in French, "80%" in English). */
const percent = (share: number) => new Intl.NumberFormat(currentLanguage(), { style: 'percent', maximumFractionDigits: 0 }).format(share);
/** Whole seconds in the reader's language. */
const seconds = (n: number) => new Intl.NumberFormat(currentLanguage(), { style: 'unit', unit: 'second', maximumFractionDigits: 0 }).format(n);

const CHECKS = ['answered', 'cited', 'no_error', 'within_budget'] as const;

const number = (n: number) => new Intl.NumberFormat(currentLanguage(), { maximumFractionDigits: 4 }).format(n);

/**
 * A team's reference questions asked again with a model the organization
 * has, to see how it does on the team's own questions before giving it a
 * task: each answer checked without a second model, and how many of the
 * reference figures it found again.
 */
/** active: the team is the one open in the app; an answer's conversation opens only there. */
export function TeamEvals({ team, active = true }: { team: string; active?: boolean }) {
  const uid = useId();
  const { data, error, reload } = useLoad(() => admin.teamEvals(team), [team]);
  const action = useAction();
  const [model, setModel] = useState('');
  const [repeats, setRepeats] = useState(1);
  /** The assistant may hand side questions to helpers in this run: compared with a run without them. */
  const [helpers, setHelpers] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const running = data?.runs.some((r) => !r.finished_at) ?? false;

  // A run goes on in the background: read again while one runs.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void reload(), 5_000);
    return () => clearInterval(timer);
  }, [running, reload]);

  if (!data) {
    return (
      <SettingsSection title={t('eval.title')} description={t('eval.desc')}>
        <div className="set-row">{error ? <LoadFailed error={error} retry={reload} compact /> : <p className="muted">{t('app.loading')}</p>}</div>
      </SettingsSection>
    );
  }
  const chosen = model || data.analysis_model || data.models[0]?.id || '';
  const maxUsd = data.cases * repeats * data.max_usd_per_question;

  const start = () => {
    void action.confirmRun(plural(data.cases * repeats, 'eval.confirm.one', 'eval.confirm.other', { max: formatUsd(maxUsd) }), { confirm: t('eval.start') }, async () => {
      await admin.startEval(team, { model_id: chosen, repeats, ...(helpers ? { delegation: true } : {}) });
      await reload();
    });
  };

  return (
    <>
      <SettingsSection title={t('eval.title')} description={t('eval.desc')}>
        {data.cases === 0 ? (
          <p className="set-row muted">{t('eval.noCases')}</p>
        ) : (
          <>
            <p className="set-row muted small">
              {t('eval.verifiedOf', { verified: data.verified ?? 0, n: data.cases })} {t('eval.verifyHow')}
            </p>
            <SettingRow
              id={`${uid}-eval-model`}
              label={t('eval.model')}
              control={
                <select id={`${uid}-eval-model`} value={chosen} onChange={(e) => setModel(e.target.value)}>
                  {data.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} · {m.provider}
                    </option>
                  ))}
                </select>
              }
            />
            <SettingRow
              id={`${uid}-eval-repeats`}
              label={t('eval.repeats')}
              description={t('eval.repeatsDesc')}
              control={
                <select id={`${uid}-eval-repeats`} value={repeats} onChange={(e) => setRepeats(Number(e.target.value))}>
                  {Array.from({ length: data.max_repeats }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              }
            />
            <SettingRow
              id={`${uid}-eval-helpers`}
              label={t('eval.helpers')}
              description={t('eval.helpersDesc')}
              control={<Switch id={`${uid}-eval-helpers`} checked={helpers} describedBy={`${uid}-eval-helpers-desc`} onChange={setHelpers} />}
            />
            <div className="set-foot">
              <div className="set-foot-start">
                <span className="muted small">{plural(data.cases * repeats, 'eval.cost.one', 'eval.cost.other', { max: formatUsd(maxUsd) })}</span>
                <ErrorText>{action.error}</ErrorText>
              </div>
              {/* They run with the access of whoever starts them: an admin who is not in the team is told so, before. */}
              {data.can_start === false ? (
                <span className="muted small">{t('eval.notMember')}</span>
              ) : (
                <button type="button" className="btn btn-primary" disabled={action.busy || running || !chosen} onClick={() => void start()}>
                  {t('eval.start')}
                </button>
              )}
            </div>
          </>
        )}
      </SettingsSection>

      {data.cases > 0 && data.monthly && (
        <SettingsSection title={t('guideChecks.title')}>
          <MonthlyRow
            team={team}
            monthly={data.monthly}
            verified={data.verified ?? 0}
            model={data.models.find((m) => m.id === data.analysis_model)?.label ?? ''}
            maxUsd={(data.verified ?? 0) * data.max_usd_per_question}
            onChange={() => void reload()}
          />
        </SettingsSection>
      )}

      {data.runs.length > 0 && (
        <SettingsSection wide title={t('eval.runs')}>
          <div className="table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>{t('eval.model')}</th>
                  <th>{t('eval.when')}</th>
                  <th>{t('eval.passed')}</th>
                  <th>{t('eval.spent')}</th>
                  <th>
                    <span className="sr-only">{t('eval.details')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.runs.map((r) => (
                  <RunRows key={r.id} run={r} active={active} open={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)} />
                ))}
              </tbody>
            </table>
          </div>
        </SettingsSection>
      )}
    </>
  );
}

/**
 * The monthly check: on the first of each month the verified answers are asked again with the model the team's
 * analyses use, as whoever turned it on; it needs a verified answer to ask.
 */
function MonthlyRow(props: { team: string; monthly: MonthlyChecks; verified: number; model: string; maxUsd: number; onChange: () => void }) {
  const uid = useId();
  const action = useAction();
  const { monthly } = props;
  const toggle = (on: boolean) =>
    void action.run(async () => {
      await admin.setMonthlyChecks(props.team, on);
      props.onChange();
    });
  return (
    <SettingRow
      id={`${uid}-monthly`}
      label={t('eval.monthly')}
      description={
        <>
          {props.verified === 0 && !monthly.on ? t('eval.monthlyNone') : t('eval.monthlyDesc', { verified: props.verified, model: props.model || '—', max: formatUsd(props.maxUsd) })}
          {monthly.on && monthly.by && <> {t('eval.monthlyBy', { name: monthly.by })}</>}
        </>
      }
      control={
        <Switch
          id={`${uid}-monthly`}
          checked={monthly.on}
          disabled={action.busy || (props.verified === 0 && !monthly.on)}
          describedBy={`${uid}-monthly-desc`}
          onChange={toggle}
        />
      }
    >
      {action.error && <ErrorText>{action.error}</ErrorText>}
    </SettingRow>
  );
}

function RunRows({ run, active, open, onToggle }: { run: TeamEvalRun; active: boolean; open: boolean; onToggle: () => void }) {
  // An answer is a conversation of whoever started the run, read in this team: the link only where it opens.
  const canOpen = run.mine !== false && active;
  const total = run.cases * run.repeats;
  const figures = run.results.filter((x) => x.figures !== null);
  const found = figures.length ? figures.reduce((n, x) => n + x.figures!, 0) / figures.length : null;
  return (
    <>
      <tr>
        <td>{run.label}</td>
        <td>{formatDate(run.started_at)}</td>
        <td>
          {run.reason === 'guide' && <span className="tag">{t('eval.afterGuide')}</span>}
          {run.reason === 'monthly' && <span className="tag">{t('eval.monthlyTag')}</span>}
          {run.delegation && <span className="tag">{t('eval.helpersTag')}</span>}{' '}
          {run.verified ? (
            // Verified answers first: the figures the team approved, given again or not.
            <span className={run.unchanged === run.verified ? '' : 'warn-text'}>
              {run.unchanged !== run.verified && <Icon icon={TriangleAlert} />}
              {t('eval.unchanged', { n: run.unchanged ?? 0, total: run.verified })}
              {' · '}
            </span>
          ) : null}
          {run.finished_at ? t('eval.passedOf', { passed: run.passed, total }) : t('eval.running', { done: run.results.length, total })}
          {run.stopped && <span className="muted"> · {t('eval.stopped', { done: run.results.length })}</span>}
          {found !== null && <span className="muted"> · {t('eval.figures', { pct: percent(found) })}</span>}
        </td>
        <td>{formatUsd(run.usd)}</td>
        <td>
          <button type="button" className="btn btn-small btn-ghost" aria-expanded={open} onClick={onToggle}>
            {t('eval.details')}
          </button>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={5}>
            <ul className="eval-results">
              {run.results.map((x) => (
                <li key={`${x.question}:${x.attempt}`} className={x.passed ? 'is-pass' : 'is-fail'}>
                  <strong>{x.passed ? '✓' : '✗'}</strong> {x.question}
                  {run.repeats > 1 && <span className="muted"> ({x.attempt})</span>}
                  <span className="muted small">
                    {' '}
                    · {CHECKS.filter((c) => !x.checks[c]).map((c) => t(`eval.check.${c}`)).join(', ') || t('eval.allChecks')} ·{' '}
                    {plural(x.steps, 'eval.steps.one', 'eval.steps.other')} · {seconds(x.seconds)} · {formatUsd(x.usd)}
                    {x.figures !== null && ` · ${t('eval.figures', { pct: percent(x.figures) })}`}
                  </span>
                  {x.verdict && (
                    <>
                      {' '}
                      {x.verdict === 'same' ? <span className="tag good">{t('eval.verdict.same')}</span> : <WarnTag>{t(`eval.verdict.${x.verdict}`)}</WarnTag>}
                    </>
                  )}
                  {x.conversation_id && canOpen && (
                    <>
                      {' '}
                      <Link href={pageChatHref('analysis', x.conversation_id)}>{t('eval.open')}</Link>
                    </>
                  )}
                  {x.case_id && x.verdict && (
                    <>
                      {' · '}
                      <Link href={pageChatHref('analysis', x.case_id)}>{t('eval.reference')}</Link>
                    </>
                  )}
                  {x.compared && x.compared.length > 0 && (
                    <ul className="eval-figures small">
                      {x.compared.map((f) => (
                        <li key={f.label} className={f.found === null ? 'warn-text' : undefined}>
                          {f.label}: {t('eval.expected', { value: number(f.expected), tolerance: number(f.tolerance) })} →{' '}
                          {f.found === null ? t('eval.notFound') : number(f.found)}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
}
