import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, errorText, type DashboardLanguage, type DashboardTexts } from '../../api';
import { currentLanguage, LANGUAGES, plural, t, type Language, type MessageKey } from '../../i18n';
import { confirmAction, ErrorText } from '../../ui';

/**
 * The page in other languages, for editors: the language it is written in,
 * and for each other language how much of it is translated, with the
 * assistant to translate what is missing, a table to correct translations by
 * hand, a preview of the draft in it, and a way to take it out. Each change
 * is a new draft; readers see it once it is published, in the language they
 * use the platform in.
 */
export function LanguagesPanel(props: {
  name: string;
  /** The latest draft's number: the texts are read again when it changes. */
  draftVersion: number;
  busy: boolean;
  /** The team has the assistant: it can translate. */
  canTranslate: boolean;
  /** The language the draft is previewed in, if any. */
  preview: Language | null;
  onPreview: (lang: Language | null) => void;
  /** A change saved a new draft. */
  onSaved: () => void;
}) {
  const { name } = props;
  const [data, setData] = useState<DashboardTexts | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  /** What is running: a language translating, the written language changing, a table saving. */
  const [working, setWorking] = useState<string | null>(null);
  const [editing, setEditing] = useState<Language | null>(null);

  useEffect(() => {
    let live = true;
    api.dashboardTexts(name).then(
      (d) => live && setData(d),
      (err: unknown) => live && setError(errorText(err)),
    );
    return () => {
      live = false;
    };
  }, [name, props.draftVersion]);

  const run = async (what: string, work: () => Promise<string | undefined>) => {
    setWorking(what);
    setError('');
    setNotice('');
    try {
      const said = await work();
      if (said) setNotice(said);
      props.onSaved();
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setWorking(null);
    }
  };
  const busy = props.busy || working !== null;

  if (!data) {
    return (
      <section className="langs-panel stack">
        {error ? <ErrorText small>{error}</ErrorText> : <p className="muted small">{t('texts.loading')}</p>}
      </section>
    );
  }

  if (editing) {
    return (
      <TranslationsEditor
        data={data}
        lang={editing}
        busy={busy}
        onCancel={() => setEditing(null)}
        onSave={async (changes) => {
          const done = await run('table', async () => {
            await api.setDashboardTexts(name, { texts: { [editing]: changes }, base_version: data.version });
            return t('texts.saved');
          });
          if (done) setEditing(null);
        }}
        error={error}
      />
    );
  }

  return (
    <section className="langs-panel stack">
      <p className="muted small">{t('texts.intro')}</p>
      <label className="field">
        <span>{t('texts.written')}</span>
        <select
          value={data.language}
          disabled={busy}
          onChange={(e) => {
            const language = e.target.value as Language;
            void run('written', async () => {
              await api.setDashboardTexts(name, { language, base_version: data.version });
              return undefined;
            });
          }}
        >
          {(Object.keys(LANGUAGES) as Language[]).map((l) => (
            <option key={l} value={l}>
              {LANGUAGES[l]}
            </option>
          ))}
        </select>
      </label>
      {!data.language_set && <p className="muted small">{t('texts.writtenTeam')}</p>}
      {data.texts.length === 0 ? (
        <p className="muted small">{t('texts.none')}</p>
      ) : (
        <ul className="langs-list">
          {data.languages.map(({ language: l, total, translated }) => {
            const missing = total - translated;
            const previewing = props.preview === l;
            return (
              <li key={l} className="langs-row">
                <div className="langs-head">
                  <strong>{LANGUAGES[l]}</strong>
                  <span className="muted small">{translated === 0 ? t('texts.notYet') : missing === 0 ? t('texts.all') : t('texts.progress', { n: translated, total })}</span>
                </div>
                {total > 0 && (
                  <div className="langs-bar" aria-hidden="true">
                    <span style={{ width: `${Math.round((translated / total) * 100)}%` }} />
                  </div>
                )}
                <div className="row">
                  {props.canTranslate && missing > 0 && (
                    <button
                      type="button"
                      className="btn btn-small btn-primary"
                      disabled={busy}
                      onClick={() =>
                        void run(`translate:${l}`, async () => {
                          const r = await api.translateDashboard(name, l, { base_version: data.version });
                          const done = plural(r.translated, 'texts.translated.one', 'texts.translated.other');
                          return r.skipped ? `${done} ${t('texts.skipped', { n: r.skipped })}` : done;
                        })
                      }
                    >
                      {working === `translate:${l}` ? t('texts.translating') : translated ? t('texts.translateMissing', { n: missing }) : t('texts.translate')}
                    </button>
                  )}
                  <button type="button" className="btn btn-small" disabled={busy} onClick={() => setEditing(l)}>
                    {translated ? t('texts.edit') : t('texts.write')}
                  </button>
                  {translated > 0 && (
                    <button type="button" className="btn btn-small btn-ghost" aria-pressed={previewing} disabled={props.busy} onClick={() => props.onPreview(previewing ? null : l)}>
                      {previewing ? t('texts.stopPreview') : t('texts.preview')}
                    </button>
                  )}
                  {translated > 0 && (
                    <button
                      type="button"
                      className="btn btn-small btn-ghost"
                      disabled={busy}
                      onClick={() =>
                        void (async () => {
                          if (!(await confirmAction(t('texts.removeConfirm', { language: LANGUAGES[l] }), { danger: true, confirm: t('texts.remove') }))) return;
                          if (previewing) props.onPreview(null);
                          await run(`remove:${l}`, async () => {
                            await api.setDashboardTexts(name, { texts: { [l]: null }, base_version: data.version });
                            return undefined;
                          });
                        })()
                      }
                    >
                      {t('texts.remove')}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {notice && (
        <p className="small" role="status">
          {notice}
        </p>
      )}
      <p className="muted small">{t('texts.publishNote')}</p>
      <ErrorText small>{error}</ErrorText>
    </section>
  );
}

/** Where the server says a text is, by kind; inside a block, its name ("Summary · pt-kpi label" for the model). */
const WHERE: Record<string, MessageKey> = {
  title: 'texts.where.title',
  description: 'texts.where.description',
  tab: 'texts.where.tab',
  filter: 'texts.where.filter',
  'filter hint': 'texts.where.filterHint',
  'filter unit': 'texts.where.filterUnit',
  'download name': 'texts.where.download',
  'detail list': 'texts.where.detail',
  'detail column': 'texts.where.detailColumn',
  'editable table': 'texts.where.editable',
  page: 'texts.where.page',
};

/** Where a text is, in the person's words. */
export function whereLabel(where: string): string {
  const block = where.split(' · ')[0]!;
  if (Object.hasOwn(WHERE, block)) return t(WHERE[block]!);
  return t('texts.where.block', { block });
}

/** A language's translations, a row per text of the page, to write or correct by hand. */
function TranslationsEditor(props: {
  data: DashboardTexts;
  lang: Language;
  busy: boolean;
  error: string;
  onCancel: () => void;
  /** The rows changed: text → translation, an empty one taken out. */
  onSave: (changes: Record<string, string>) => Promise<void>;
}) {
  const { data, lang } = props;
  const saved = useMemo(() => data.translations[lang] ?? {}, [data, lang]);
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...saved }));
  const [onlyMissing, setOnlyMissing] = useState(false);
  const changes = useMemo(() => {
    const out: Record<string, string> = {};
    for (const p of data.texts) {
      const now = (values[p.text] ?? '').trim();
      if (now !== (saved[p.text] ?? '')) out[p.text] = now;
    }
    return out;
  }, [data.texts, values, saved]);
  const shown = onlyMissing ? data.texts.filter((p) => !saved[p.text]) : data.texts;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void props.onSave(changes);
  };

  return (
    <form className="langs-panel stack" onSubmit={submit}>
      <div className="langs-editor-head">
        <h3 className="subhead">{t('texts.editTitle', { language: LANGUAGES[lang] })}</h3>
        <label className="check small">
          <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />
          <span>{t('texts.onlyMissing')}</span>
        </label>
      </div>
      <p className="muted small">{t('texts.editHint')}</p>
      <ol className="texts-edit">
        {shown.map((p) => (
          <li key={p.text}>
            <label className="field">
              <span className="texts-original">
                {p.text}
                <span className="muted small"> · {whereLabel(p.where)}</span>
              </span>
              <input
                type="text"
                value={values[p.text] ?? ''}
                lang={lang}
                maxLength={2000}
                placeholder={p.text}
                onChange={(e) => setValues((v) => ({ ...v, [p.text]: e.target.value }))}
              />
            </label>
          </li>
        ))}
      </ol>
      {shown.length === 0 && <p className="muted small">{t('texts.noneMissing')}</p>}
      <div className="row">
        <button type="submit" className="btn btn-small btn-primary" disabled={props.busy || Object.keys(changes).length === 0}>
          {t('texts.save')}
        </button>
        <button type="button" className="btn btn-small btn-ghost" disabled={props.busy} onClick={props.onCancel}>
          {t('texts.back')}
        </button>
      </div>
      <ErrorText small>{props.error}</ErrorText>
    </form>
  );
}

/**
 * Above the page, when it is not in the language it was written in: that it
 * was translated, and a way to read it as written; for an editor previewing
 * the draft in a language, that it is a preview, and a way to end it. Also
 * when a reader asked for it as written, the way back to their language.
 */
export function TranslatedNote(props: {
  language: DashboardLanguage | undefined;
  preview: Language | null;
  asWritten: boolean;
  onAsWritten: (on: boolean) => void;
  onStopPreview: () => void;
}) {
  const { language, preview } = props;
  if (!language) return null;
  const mine = currentLanguage();
  let text: string;
  let action: { label: string; run: () => void };
  if (preview && language.translated === preview) {
    text = t('texts.previewing', { language: LANGUAGES[preview] });
    action = { label: t('texts.stopPreview'), run: props.onStopPreview };
  } else if (language.translated) {
    text = t('texts.translatedFrom', { language: LANGUAGES[language.written] });
    action = { label: t('texts.seeWritten'), run: () => props.onAsWritten(true) };
  } else if (props.asWritten && language.written !== mine && language.available.includes(mine)) {
    text = t('texts.shownWritten', { language: LANGUAGES[language.written] });
    action = { label: t('texts.seeIn', { language: LANGUAGES[mine] }), run: () => props.onAsWritten(false) };
  } else return null;
  return (
    <p className="translated-note small muted" role="status">
      <span>{text}</span>{' '}
      <button type="button" className="translated-note-action" onClick={action.run}>
        {action.label}
      </button>
    </p>
  );
}
