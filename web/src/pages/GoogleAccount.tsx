import { useId, useState } from 'react';
import { FileUp, KeyRound, TriangleAlert } from 'lucide-react';
import { admin } from '../api/admin';
import { formatDay, ErrorText, Icon, useAction } from '../ui';
import { t } from '../i18n';
import { readText } from '../lib/files';
import { ON_OPEN, useQuery } from '../lib/query';

/**
 * The team's Google service account, in the card of its files' connection: for importing Google sheets shared with
 * no one but it. A lead pastes (or picks) the account's JSON key; the server keeps it only once Google gives a token
 * for it, and from then on shows its email only. Anyone who imports files in the team can read every sheet shared
 * with the account, which the form says.
 */
export function GoogleAccount({ team }: { team: string }) {
  const { data, error, reload } = useQuery(['admin', 'googleAccount', team], () => admin.googleAccount(team), ON_OPEN);
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState('');
  const action = useAction();
  const ids = useId();
  const account = data?.account ?? null;

  const save = () =>
    action.run(async () => {
      await admin.setGoogleAccount(team, key);
      setKey('');
      setEditing(false);
      await reload();
    });
  const remove = () =>
    action.confirmRun(t('google.confirmRemove', { email: account!.email }), { danger: true, confirm: t('google.remove') }, async () => {
      await admin.removeGoogleAccount(team);
      await reload();
    });
  const pick = (file: File | undefined) => {
    if (!file) return;
    // A key file is a few KB: anything much larger is not one.
    if (file.size > 20_000) return action.setError(t('google.keyFile.large'));
    void action.run(async () => setKey(await readText(file)));
  };

  return (
    <div className="google-account">
      <h3>
        <Icon icon={KeyRound} />
        {t('google.title')}
      </h3>
      <p className="muted small">{t('google.intro')}</p>
      <ErrorText small>{error}</ErrorText>
      {data && !editing && (
        <div className="row spread">
          {account ? (
            <span className="small">
              {t('google.account', { email: account.email })}
              <span className="muted"> · {account.set_by ? t('google.setBy', { name: account.set_by, day: formatDay(account.set_at) }) : formatDay(account.set_at)}</span>
            </span>
          ) : (
            <span className="muted small">{t('google.none')}</span>
          )}
          <span className="row">
            <button type="button" className="btn btn-small" onClick={() => setEditing(true)}>
              {account ? t('google.replace') : t('google.add')}
            </button>
            {account && (
              <button type="button" className="btn btn-small btn-danger-quiet" disabled={action.busy} onClick={() => void remove()}>
                {t('google.remove')}
              </button>
            )}
          </span>
        </div>
      )}
      {editing && (
        <form
          className="stack-tight"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label className="field">
            <span>{t('google.key')}</span>
            <textarea
              rows={5}
              spellCheck={false}
              autoComplete="off"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              aria-describedby={`${ids}-hint`}
              placeholder='{ "type": "service_account", … }'
            />
          </label>
          <p id={`${ids}-hint`} className="muted small">
            {t('google.keyHint')}
          </p>
          <p className="small warn-text">
            <Icon icon={TriangleAlert} />
            {t('google.reach')}
          </p>
          <ErrorText small>{action.error}</ErrorText>
          <div className="row">
            <label className="btn btn-small">
              <Icon icon={FileUp} />
              {t('google.keyFile')}
              <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => pick(e.target.files?.[0])} />
            </label>
            <span className="grow" />
            <button
              type="button"
              className="btn btn-small btn-ghost"
              onClick={() => {
                setEditing(false);
                setKey('');
                action.setError('');
              }}
            >
              {t('common.cancel')}
            </button>
            <button type="submit" className="btn btn-small btn-primary" disabled={action.busy || !key.trim()}>
              {action.busy ? t('google.checking') : t('google.save')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
