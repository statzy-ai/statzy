import { AssistantNotes } from './chat/AssistantNotes';
import { ConnectedAppsSection } from './ConnectedApps';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { KeyRound, ShieldCheck, Smartphone, TriangleAlert } from 'lucide-react';
import { errorText, security, type Proof, type TwoFactorSetup, type TwoFactorStatus } from '../api';
import { t } from '../i18n';
import { ErrorText, formatDate, Icon, Notice, RetryError } from '../ui';
import { MyAppsSection } from './MyApps';
import { PasswordSection } from './PasswordSection';
import { MyDeliveries } from './MyDeliveries';
import { SessionsSection } from './SessionsSection';
import { CodeField, passkeyError, RecoveryCodes, TwoFactorEnroll } from './TwoFactorSignIn';
import { createPasskey, passkeysSupported, signWithPasskey } from '../webauthn';

/**
 * Shows it is the person before something that asks for it (new recovery
 * codes, adding or removing a way of two-step sign-in): one of their passkeys,
 * or a code from the app or a recovery code.
 */
function ProofConfirm({
  label,
  danger,
  status,
  onSubmit,
  onCancel,
}: {
  label: string;
  danger?: boolean;
  status: TwoFactorStatus;
  onSubmit: (proof: Proof) => Promise<void>;
  onCancel: () => void;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const app = status.app_since !== null;
  const passkey = status.passkeys.length > 0 && passkeysSupported();
  const run = async (proof: () => Promise<Proof>) => {
    setBusy(true);
    setError('');
    try {
      await onSubmit(await proof());
    } catch (err) {
      setError(passkeyError(err));
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => ({ code: code.trim() }));
  };
  return (
    <form className="stack tf-confirm" onSubmit={submit}>
      <p className="muted small">{t('tf.confirm.lead')}</p>
      {passkey && (
        <div>
          <button type="button" className="btn" disabled={busy} onClick={() => void run(async () => ({ passkey: await signWithPasskey(await security.passkeyConfirm()) }))}>
            <Icon icon={KeyRound} />
            {t('tf.confirm.passkey')}
          </button>
        </div>
      )}
      <CodeField value={code} onChange={setCode} app={app} />
      <ErrorText small>{error}</ErrorText>
      <div className="row">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          {t('tf.cancel')}
        </button>
        <button type="submit" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy || !code.trim()}>
          {label}
        </button>
      </div>
    </form>
  );
}

/** Adding a passkey: its name, what shows it is the person where two-step sign-in is on, then the browser's prompt. */
function AddPasskey({ status, onAdded, onCancel }: { status: TwoFactorStatus; onAdded: (codes: string[]) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const add = async (proof: Proof) => {
    const created = await createPasskey(await security.passkeyOptions(proof));
    onAdded((await security.addPasskey(created, name.trim())).recovery_codes);
  };
  const nameField = (
    <label className="field">
      <span>{t('tf.passkeys.name')}</span>
      <input maxLength={60} placeholder={t('tf.passkeys.namePlaceholder')} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
    </label>
  );
  if (status.enabled) {
    return (
      <div className="stack">
        {nameField}
        <ProofConfirm label={t('tf.passkeys.create')} status={status} onSubmit={add} onCancel={onCancel} />
      </div>
    );
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await add({});
    } catch (err) {
      setError(passkeyError(err));
      setBusy(false);
    }
  };
  return (
    <form className="stack" onSubmit={(e) => void submit(e)}>
      {nameField}
      <ErrorText small>{error}</ErrorText>
      <div className="row">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          {t('tf.cancel')}
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          <Icon icon={KeyRound} />
          {t('tf.passkeys.create')}
        </button>
      </div>
    </form>
  );
}

type Doing = { kind: 'passkey' } | { kind: 'appProof' } | { kind: 'app'; setup?: TwoFactorSetup } | { kind: 'recovery' } | { kind: 'appOff' } | { kind: 'remove'; id: string };

/** The person's own page: their password, two-step sign-in (passkeys, the authenticator app, recovery codes), sessions and what is sent to them. */
export function SecurityPage() {
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [error, setError] = useState('');
  const [doing, setDoing] = useState<Doing | null>(null);
  const [codes, setCodes] = useState<{ list: string[]; notice: string } | null>(null);
  const [notice, setNotice] = useState('');
  // A new password, or two-step sign-in turned on, ends sessions: the list of them is read again.
  const [sessionsChanged, setSessionsChanged] = useState(0);
  const sessionsEnded = useCallback(() => setSessionsChanged((n) => n + 1), []);

  // A failed read says so with a way to try again; one that works clears it.
  const load = useCallback(() => {
    setError('');
    return security.status().then(
      (s) => setStatus(s),
      (err: unknown) => setError(errorText(err)),
    );
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const appSetup = doing?.kind === 'app' ? doing.setup : undefined;
  // Set up before, after a proof (the person has passkeys): the secret it gave; otherwise asked for now.
  const start = useCallback(() => (appSetup ? Promise.resolve(appSetup) : security.setup()), [appSetup]);
  const confirm = useCallback((c: string) => security.confirm(c), []);

  /** Done with something: the list read again, and what to say. */
  const done = (said = '') => {
    setDoing(null);
    setCodes(null);
    if (said) setNotice(said);
    void load();
  };
  /** The first way of two-step sign-in brings recovery codes, and closes the person's other sessions. */
  const turnedOn = () => {
    sessionsEnded();
    return t('tf.page.turnedOn');
  };

  const removing = doing?.kind === 'remove' ? doing.id : null;
  const required = status?.required ?? false;
  /** The last way left, where it is required: it cannot go. */
  const last = (status ? (status.app_since ? 1 : 0) + status.passkeys.length : 0) <= 1;

  return (
    <div className="page narrow security-page">
      <h1>{t('tf.page.title')}</h1>
      <PasswordSection onChanged={sessionsEnded} />
      <section className="panel stack">
        <h2 className="row">
          <Icon icon={ShieldCheck} />
          {t('tf.page.section')}
        </h2>
        <p className="muted">{t('tf.page.intro')}</p>
        <RetryError error={error} retry={load} />
        {notice && (
          <Notice tone="good" onClose={() => setNotice('')}>
            <p>{notice}</p>
          </Notice>
        )}
        {!status ? (
          !error && <p className="muted small">{t('app.loading')}</p>
        ) : codes ? (
          <RecoveryCodes codes={codes.list} onDone={() => done(codes.notice)} />
        ) : (
          <div className="stack">
            <p>
              <span className={`tag ${status.enabled ? 'good' : ''}`}>{t(status.enabled ? 'tf.page.on' : 'tf.page.off')}</span>
            </p>
            {status.required && !status.enabled && (
              <p className="small schedule-error">
                <Icon icon={TriangleAlert} />
                <span>{t('tf.page.requiredOff')}</span>
              </p>
            )}

            <div className="stack tf-way">
              <h3 className="row">
                <Icon icon={KeyRound} />
                {t('tf.passkeys.title')}
              </h3>
              <p className="muted small">{t('tf.passkeys.desc')}</p>
              {status.passkeys.length > 0 && (
                <ul className="tf-passkeys">
                  {status.passkeys.map((k) => (
                    <li key={k.id} className="stack-tight">
                      <div className="row tf-passkey">
                        <span className="tf-passkey-name">{k.name}</span>
                        <span className="muted small">
                          {t('tf.passkeys.added', { when: formatDate(k.created_at) })} ·{' '}
                          {k.last_used_at ? t('tf.passkeys.lastUsed', { when: formatDate(k.last_used_at) }) : t('tf.passkeys.neverUsed')}
                        </span>
                        {removing !== k.id && !(required && last) && (
                          <button type="button" className="btn btn-small" aria-label={t('tf.passkeys.removeLabel', { name: k.name })} onClick={() => setDoing({ kind: 'remove', id: k.id })}>
                            {t('tf.passkeys.remove')}
                          </button>
                        )}
                      </div>
                      {removing === k.id && (
                        <ProofConfirm
                          label={t('tf.passkeys.remove')}
                          danger
                          status={status}
                          onSubmit={async (proof) => {
                            await security.removePasskey(k.id, proof);
                            done(last ? t('tf.page.turnedOff') : t('tf.passkeys.removedNotice'));
                          }}
                          onCancel={() => setDoing(null)}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {doing?.kind === 'passkey' ? (
                <AddPasskey
                  status={status}
                  onAdded={(list) => (list.length ? setCodes({ list, notice: turnedOn() }) : done(t('tf.passkeys.addedNotice')))}
                  onCancel={() => setDoing(null)}
                />
              ) : passkeysSupported() ? (
                <div>
                  <button type="button" className="btn" onClick={() => setDoing({ kind: 'passkey' })}>
                    {t('tf.passkeys.add')}
                  </button>
                </div>
              ) : (
                <p className="muted small">{t('tf.passkey.unsupported')}</p>
              )}
            </div>

            <div className="stack tf-way">
              <h3 className="row">
                <Icon icon={Smartphone} />
                {t('tf.app.title')}
              </h3>
              {doing?.kind === 'app' ? (
                <TwoFactorEnroll
                  start={start}
                  confirm={confirm}
                  onDone={() => {
                    const first = !status.enabled;
                    done(first ? turnedOn() : t('tf.app.added'));
                  }}
                  onCancel={() => setDoing(null)}
                />
              ) : doing?.kind === 'appProof' ? (
                <ProofConfirm
                  label={t('tf.app.setup')}
                  status={status}
                  onSubmit={async (proof) => setDoing({ kind: 'app', setup: await security.setup(proof) })}
                  onCancel={() => setDoing(null)}
                />
              ) : status.app_since ? (
                <>
                  <p className="small muted">{t('tf.app.on', { when: formatDate(status.app_since) })}</p>
                  {doing?.kind === 'appOff' ? (
                    <ProofConfirm
                      label={t('tf.app.remove')}
                      danger
                      status={status}
                      onSubmit={async (proof) => {
                        await security.off(proof);
                        done(status.passkeys.length ? t('tf.app.removed') : t('tf.page.turnedOff'));
                      }}
                      onCancel={() => setDoing(null)}
                    />
                  ) : (
                    !(required && last) && (
                      <div>
                        <button type="button" className="btn btn-danger" onClick={() => setDoing({ kind: 'appOff' })}>
                          {t('tf.app.remove')}
                        </button>
                      </div>
                    )
                  )}
                </>
              ) : (
                <>
                  <p className="small muted">{t('tf.app.desc')}</p>
                  <div>
                    <button type="button" className="btn" onClick={() => setDoing({ kind: status.enabled ? 'appProof' : 'app' })}>
                      {t('tf.app.setup')}
                    </button>
                  </div>
                </>
              )}
            </div>

            {status.enabled && (
              <div className="stack tf-way">
                <h3>{t('tf.recovery.title')}</h3>
                {/* Few codes left: the warning colour, with its sign. */}
                {status.recovery_left <= 2 ? (
                  <p className="small schedule-error">
                    <Icon icon={TriangleAlert} />
                    <span>{t('tf.page.recoveryLeft', { n: status.recovery_left })}</span>
                  </p>
                ) : (
                  <p className="small muted">{t('tf.page.recoveryLeft', { n: status.recovery_left })}</p>
                )}
                {doing?.kind === 'recovery' ? (
                  <ProofConfirm
                    label={t('tf.page.newRecovery')}
                    status={status}
                    onSubmit={async (proof) => setCodes({ list: (await security.recovery(proof)).recovery_codes, notice: '' })}
                    onCancel={() => setDoing(null)}
                  />
                ) : (
                  <div>
                    <button type="button" className="btn" onClick={() => setDoing({ kind: 'recovery' })}>
                      {t('tf.page.newRecovery')}
                    </button>
                  </div>
                )}
              </div>
            )}
            {status.required && status.enabled && <p className="muted small">{t('tf.page.required')}</p>}
          </div>
        )}
      </section>
      <SessionsSection changed={sessionsChanged} />
      <ConnectedAppsSection />
      <MyAppsSection />
      <MyDeliveries />
      {/* What the assistant should know about the person, in the team open now. */}
      <section className="panel stack">
        <AssistantNotes />
      </section>
    </div>
  );
}
