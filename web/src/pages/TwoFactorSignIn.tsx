import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { KeyRound } from 'lucide-react';
import { account, errorText, saveBlob, type SecondStepMethod, type TwoFactorSetup } from '../api';
import { t } from '../i18n';
import { CopyButton, ErrorText, Icon, useAction } from '../ui';
import { cancelled, createPasskey, passkeysSupported, signWithPasskey } from '../webauthn';
import { SIGN_IN_TICKET_MINUTES } from '../../../src/shared/limits';

/**
 * Two-step sign-in where a person signs in: the code box, setting it up with
 * an authenticator app, the recovery codes, and the card that asks for the
 * code after the password. In its own module so the sign-in page does not
 * carry the security page.
 */

const qrSource = (svg: string) => `data:image/svg+xml;base64,${btoa(svg)}`;

/** What a passkey prompt that failed says: nothing alarming when the person closed it. */
export const passkeyError = (err: unknown) => (cancelled(err) ? t('tf.passkey.cancelled') : errorText(err));

/**
 * A code field: six digits from the app, or a recovery code. `app` false: the
 * person has no app (passkeys only), so a recovery code is what they can type.
 */
export function CodeField({ value, onChange, recovery = true, app = true }: { value: string; onChange: (v: string) => void; recovery?: boolean; app?: boolean }) {
  return (
    <label className="field">
      <span>{t(!app ? 'tf.codeRecovery' : recovery ? 'tf.code' : 'tf.codeApp')}</span>
      <input
        className="tf-code"
        autoComplete="one-time-code"
        inputMode={recovery ? 'text' : 'numeric'}
        spellCheck={false}
        maxLength={recovery ? 20 : 8}
        required
        autoFocus={app}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

/** The recovery codes, shown once: to copy or save before going on. */
export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const text = codes.join('\n');
  const save = () => saveBlob(new Blob([`${text}\n`], { type: 'text/plain;charset=utf-8' }), 'recovery-codes.txt');
  return (
    <div className="stack tf-recovery">
      <p>{t('tf.recovery.intro')}</p>
      <ol className="tf-codes">
        {codes.map((c) => (
          <li key={c}>
            <code>{c}</code>
          </li>
        ))}
      </ol>
      <div className="row">
        <CopyButton text={text} label={t('tf.recovery.copy')} />
        <button type="button" className="btn btn-small" onClick={save}>
          {t('tf.recovery.save')}
        </button>
      </div>
      <p className="muted small">{t('tf.recovery.once')}</p>
      <div>
        <button type="button" className="btn btn-primary" onClick={onDone}>
          {t('tf.recovery.done')}
        </button>
      </div>
    </div>
  );
}

/**
 * Setting it up: the secret to scan (and to type, for an app on this
 * computer), then the code it shows. For a sign-in that requires it the
 * calls carry the sign-in's ticket; signed in, they are the person's own.
 */
export function TwoFactorEnroll(props: {
  start: () => Promise<TwoFactorSetup>;
  confirm: (code: string) => Promise<{ recovery_codes: string[] }>;
  onDone: () => void | Promise<void>;
  onCancel?: () => void;
}) {
  const { start } = props;
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const action = useAction();

  // One set-up per form: StrictMode runs effects twice in development, and a second call would make a second secret
  // (and use a second attempt of a sign-in ticket), the QR showing whichever answered last.
  const started = useRef<{ start: typeof start; setup: Promise<TwoFactorSetup> } | null>(null);
  useEffect(() => {
    let live = true;
    if (started.current?.start !== start) started.current = { start, setup: start() };
    started.current.setup.then(
      (s) => live && setSetup(s),
      (err: unknown) => live && action.setError(errorText(err)),
    );
    return () => {
      live = false;
    };
    // The action's setError is a state setter: it never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);

  if (codes) return <RecoveryCodes codes={codes} onDone={() => void props.onDone()} />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void action.run(async () => {
      const done = await props.confirm(code.trim());
      // With a passkey already, the person has recovery codes: none new to show.
      if (done.recovery_codes.length) setCodes(done.recovery_codes);
      else await props.onDone();
    });
  };

  return (
    <form className="stack tf-enroll" onSubmit={(e) => void submit(e)}>
      <p>{t('tf.enroll.scan')}</p>
      {setup ? (
        <div className="tf-qr-row">
          <img className="tf-qr" src={qrSource(setup.qr_svg)} alt={t('tf.enroll.qrAlt')} width={168} height={168} />
          <div className="stack-tight">
            <span className="muted small">{t('tf.enroll.typed')}</span>
            <code className="tf-secret">{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
            <div>
              <CopyButton text={setup.secret} label={t('tf.enroll.copySecret')} />
            </div>
          </div>
        </div>
      ) : (
        !action.error && <p className="muted small">{t('app.loading')}</p>
      )}
      <CodeField value={code} onChange={setCode} recovery={false} />
      <ErrorText small>{action.error}</ErrorText>
      <div className="row">
        {props.onCancel && (
          <button type="button" className="btn" onClick={props.onCancel} disabled={action.busy}>
            {t('tf.cancel')}
          </button>
        )}
        <button type="submit" className="btn btn-primary" disabled={action.busy || !setup || !code.trim()}>
          {t('tf.enroll.confirm')}
        </button>
      </div>
    </form>
  );
}

/** A button that runs a passkey prompt, with its own error. */
function PasskeyButton({ label, run, primary }: { label: string; run: () => Promise<void>; primary?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true);
    setError('');
    try {
      await run();
    } catch (err) {
      setError(passkeyError(err));
      setBusy(false);
    }
  };
  return (
    <div className="stack-tight">
      <button type="button" className={`btn ${primary ? 'btn-primary' : ''}`} onClick={() => void go()} disabled={busy}>
        <Icon icon={KeyRound} />
        {label}
      </button>
      <ErrorText small>{error}</ErrorText>
    </div>
  );
}

/** The second step of a sign-in whose password was right: a passkey or a code, or setting one up first where it is required. */
export function SecondStepCard({
  step,
  ticket,
  methods = ['app'],
  onSignedIn,
  onRestart,
}: {
  step: 'code' | 'enroll';
  ticket: string;
  methods?: SecondStepMethod[] | undefined;
  onSignedIn: () => Promise<void>;
  onRestart: () => void;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const start = useCallback(() => account.twoFactorSetup(ticket), [ticket]);
  const confirm = useCallback((c: string) => account.twoFactorConfirm(ticket, c), [ticket]);
  const passkey = methods.includes('passkey') && passkeysSupported();
  const app = methods.includes('app');

  if (step === 'enroll') {
    if (codes) {
      return (
        <div className="auth-card">
          <h1 className="auth-title">{t('tf.enroll.title')}</h1>
          <RecoveryCodes codes={codes} onDone={() => void onSignedIn()} />
        </div>
      );
    }
    return (
      <div className="auth-card">
        <h1 className="auth-title">{t('tf.enroll.title')}</h1>
        <p className="auth-lead">{t('tf.enroll.required', { minutes: SIGN_IN_TICKET_MINUTES })}</p>
        {passkeysSupported() && (
          <div className="stack-tight tf-enroll-passkey">
            <p className="muted small">{t('tf.enroll.passkey')}</p>
            <PasskeyButton
              label={t('tf.enroll.passkeyButton')}
              run={async () => {
                const created = await createPasskey(await account.passkeySetup(ticket));
                setCodes((await account.passkeySetupConfirm(ticket, created)).recovery_codes);
              }}
            />
          </div>
        )}
        <TwoFactorEnroll start={start} confirm={confirm} onDone={onSignedIn} onCancel={onRestart} />
      </div>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await account.twoFactor(ticket, code.trim());
      await onSignedIn();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <form className="auth-card" onSubmit={(e) => void submit(e)}>
      <h1 className="auth-title">{t('tf.code.title')}</h1>
      <p className="auth-lead">{t(passkey ? 'tf.code.leadPasskey' : app ? 'tf.code.lead' : 'tf.code.leadRecovery')}</p>
      {passkey && (
        <>
          <PasskeyButton
            primary
            label={t('tf.code.usePasskey')}
            run={async () => {
              await account.passkeyVerify(ticket, await signWithPasskey(await account.passkeyOptions(ticket)));
              await onSignedIn();
            }}
          />
          <p className="muted small tf-or">{t('tf.code.orCode')}</p>
        </>
      )}
      <CodeField value={code} onChange={setCode} app={app} />
      <ErrorText>{error}</ErrorText>
      <button type="submit" className={`btn ${passkey ? '' : 'btn-primary'}`} disabled={busy || !code.trim()}>
        {busy ? t('login.submitting') : t('tf.code.submit')}
      </button>
      <p className="auth-fine">{t(app ? 'tf.code.recoveryHint' : 'tf.code.recoveryHintPasskey')}</p>
      <button type="button" className="btn btn-ghost btn-small" onClick={onRestart}>
        {t('tf.restart')}
      </button>
    </form>
  );
}
