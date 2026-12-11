import { useId, useState } from 'react';
import { CircleCheck, Plus, ShieldAlert, Trash2, TriangleAlert } from 'lucide-react';
import { CHECK_KINDS, datasets, MAX_CHECKS, type CheckKind, type CheckResult, type CheckRule, type DatasetChecks, type DatasetDetail } from '../api/datasets';
import { currentLanguage, plural, relativeTime, t } from '../i18n';
import { ErrorText, Icon, useAction } from '../ui';

const NUMBER_TYPE = /int|float|double|decimal|numeric|real|number|money/i;

const num = (n: number) => n.toLocaleString(currentLanguage());

/** A rule in words: what the rows must hold. */
export function ruleText(rule: CheckRule): string {
  const bounds = (prefix: 'rows' | 'range') =>
    rule.min !== undefined && rule.min !== null && rule.max !== undefined && rule.max !== null
      ? t(`checks.${prefix}.between`, { column: rule.column ?? '', min: num(rule.min), max: num(rule.max) })
      : rule.min !== undefined && rule.min !== null
        ? t(`checks.${prefix}.atLeast`, { column: rule.column ?? '', min: num(rule.min) })
        : t(`checks.${prefix}.atMost`, { column: rule.column ?? '', max: num(rule.max ?? 0) });
  if (rule.kind === 'rows') return bounds('rows');
  if (rule.kind === 'range') return bounds('range');
  return t(rule.kind === 'unique' ? 'checks.unique' : 'checks.not_null', { column: rule.column ?? '' });
}

/** What a rule found, in words. */
function foundText(rule: CheckRule, r: CheckResult): string {
  if (rule.kind === 'rows') return plural(r.count ?? 0, 'checks.found.rows.one', 'checks.found.rows.other', { n: num(r.count ?? 0) });
  if (rule.kind === 'not_null') return plural(r.count ?? 0, 'checks.found.missing.one', 'checks.found.missing.other', { n: num(r.count ?? 0) });
  if (rule.kind === 'unique') return plural(r.count ?? 0, 'checks.found.repeated.one', 'checks.found.repeated.other', { n: num(r.count ?? 0) });
  return r.low === null || r.low === undefined ? t('checks.found.noValues') : t('checks.found.range', { low: num(r.low), high: num(r.high ?? r.low) });
}

/**
 * What the dataset's rows must hold: rules checked on its whole result once a day, as whoever set them, and when
 * asked. Each rule shows what the last check found; a rule that fails is said with its icon. Editors and leads add
 * and take rules away, which checks them again at once.
 */
export function ChecksSection({ detail, canEdit }: { detail: DatasetDetail; canEdit: boolean }) {
  const uid = useId();
  const [checks, setChecks] = useState<DatasetChecks | null>(detail.checks ?? null);
  const numbers = detail.columns.filter((c) => NUMBER_TYPE.test(c.type));
  const [kind, setKind] = useState<CheckKind>('rows');
  const [column, setColumn] = useState('');
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const act = useAction();
  const rules = checks?.rules ?? [];
  const status = checks?.status ?? null;
  const failed = checks?.results.filter((r) => !r.passed).length ?? 0;
  const bad = status === 'failed' || status === 'error';
  const choices = kind === 'range' ? numbers : detail.columns;
  const chosen = choices.some((c) => c.name === column) ? column : (choices[0]?.name ?? '');
  const bounded = kind === 'rows' || kind === 'range';
  const said = !checks
    ? t('checks.none')
    : !status
      ? t('checks.notYet')
      : status === 'ok'
        ? t('checks.ok')
        : status === 'failed'
          ? plural(failed, 'checks.failed.one', 'checks.failed.other', { n: failed })
          : status === 'billed'
            ? t('checks.billed')
            : t('checks.error', { detail: checks.detail ?? '' });

  const save = (next: CheckRule[]) => act.run(async () => setChecks((await datasets.setChecks(detail.name, next)).checks));
  const toNumber = (v: string) => (v.trim() === '' ? undefined : Number(v));
  const add = () => {
    const rule: CheckRule = { kind, ...(bounded ? {} : { column: chosen }) };
    if (kind === 'range') rule.column = chosen;
    if (bounded) {
      const lo = toNumber(min);
      const hi = toNumber(max);
      if (lo !== undefined) rule.min = lo;
      if (hi !== undefined) rule.max = hi;
    }
    void save([...rules, rule]).then((ok) => {
      if (ok) {
        setMin('');
        setMax('');
      }
    });
  };

  return (
    <section className="qe-notes" aria-labelledby={`${uid}-checks`}>
      <h2 className="qe-h2" id={`${uid}-checks`}>
        {t('checks.title')}
      </h2>
      <p className="muted small">{t('checks.intro')}</p>
      <p className={`small${bad ? ' warn-text' : ''}`} role="status">
        {bad && <Icon icon={TriangleAlert} />}
        {said}
        {checks?.checked_at && <span className="muted"> · {t('fresh.checked', { when: relativeTime(checks.checked_at) })}</span>}
      </p>
      {rules.length > 0 && (
        <ul className="check-list small">
          {rules.map((rule, i) => {
            const r = status === 'ok' || status === 'failed' ? checks!.results[i] : undefined;
            const text = ruleText(rule);
            return (
              <li key={`${i}:${text}`} className={r && !r.passed ? 'warn-text' : undefined}>
                {r && <Icon icon={r.passed ? CircleCheck : ShieldAlert} />}
                <span className="grow">
                  {text}
                  {r && <span className={r.passed ? 'muted' : undefined}> · {foundText(rule, r)}</span>}
                </span>
                {canEdit && (
                  <button
                    type="button"
                    className="btn btn-small btn-ghost"
                    aria-label={t('checks.remove', { rule: text })}
                    disabled={act.busy}
                    onClick={() => void save(rules.filter((_, j) => j !== i))}
                  >
                    <Icon icon={Trash2} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {canEdit && rules.length < MAX_CHECKS && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <label className="field">
            <span>{t('checks.kind')}</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as CheckKind)}>
              {CHECK_KINDS.map((k) => (
                <option key={k} value={k} disabled={k === 'range' && numbers.length === 0}>
                  {t(`checks.kind.${k}`)}
                </option>
              ))}
            </select>
          </label>
          {kind !== 'rows' && (
            <label className="field">
              <span>{t('checks.column')}</span>
              <select value={chosen} onChange={(e) => setColumn(e.target.value)}>
                {choices.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {bounded && (
            <>
              <label className="field">
                <span>{t('checks.min')}</span>
                <input type="number" inputMode="decimal" value={min} step="any" min={kind === 'rows' ? 0 : undefined} onChange={(e) => setMin(e.target.value)} />
              </label>
              <label className="field">
                <span>{t('checks.max')}</span>
                <input type="number" inputMode="decimal" value={max} step="any" min={kind === 'rows' ? 0 : undefined} onChange={(e) => setMax(e.target.value)} />
              </label>
            </>
          )}
          <button type="submit" className="btn btn-small btn-primary field-button" disabled={act.busy || (bounded && min.trim() === '' && max.trim() === '') || (!bounded && !chosen)}>
            <Icon icon={Plus} />
            {t('checks.add')}
          </button>
          {rules.length > 0 && (
            <button type="button" className="btn btn-small field-button" disabled={act.busy} onClick={() => void act.run(async () => setChecks((await datasets.runChecks(detail.name)).checks))}>
              {act.busy ? t('schema.checking') : t('fresh.checkNow')}
            </button>
          )}
        </form>
      )}
      <ErrorText>{act.error}</ErrorText>
    </section>
  );
}
