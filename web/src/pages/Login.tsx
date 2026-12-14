import { useEffect, useRef, useState, type FormEvent, useId } from 'react';
import { KeyRound } from 'lucide-react';
import { account, api, errorText, isApiError, type SecondStep } from '../api';
import { installationOptions } from '../queries';
import { t, type MessageKey } from '../i18n';
import { en } from '../locales/en';
import { Link } from '../router';
import { ErrorText, Icon, useAction } from '../ui';
import { AuthFrame } from './AuthFrame';
import { SecondStepCard } from './TwoFactorSignIn';

/** Why a single sign-on came back without a session, by the code the server put in the address. */
export function ssoErrorText(code: string): string {
  const key = `sso.error.${code}`;
  return Object.hasOwn(en, key) ? t(key as MessageKey) : t('sso.error.sso.failed');
}

/** The page the person is on, to come back to after signing in with the organization's provider; none at home. */
export function here(): string | undefined {
  const path = window.location.pathname + window.location.search + window.location.hash;
  return path === '/' ? undefined : path;
}

/**
 * Only a 401 means the email or the password is wrong; anything else (offline, the server, a wrong PUBLIC_URL that
 * refuses the request) says what happened, so nobody types their password again for nothing.
 */
const signInError = (err: unknown) => (isApiError(err, 401) ? t('login.failed') : errorText(err));

export function Login({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const uid = useId();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, setError, run } = useAction(signInError);
  const [mail, setMail] = useState<boolean | null>(null);
  const [sso, setSso] = useState<{ label: string } | 'discover' | null>(null);
  /** The password was right: a code or a passkey (or setting one up) comes next, with this ticket. */
  const [second, setSecond] = useState<SecondStep | null>(null);
  /** Which fields the error is about: both for a wrong email or password, the email for a single sign-on without it. */
  const [wrong, setWrong] = useState<'both' | 'email' | null>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const passwordWrong = wrong === 'both';
  const emailField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    installationOptions().then(
      (o) => {
        setMail(o.mail);
        setSso(o.sso ?? null);
      },
      () => setMail(false),
    );
    // A single sign-on that came back without a session says why, once: the reason stays on screen, and the
    // address forgets it, so a reload does not show it again.
    const code = new URLSearchParams(window.location.search).get('sso');
    if (code !== null) {
      setError(ssoErrorText(code));
      window.history.replaceState(window.history.state, '', window.location.pathname);
    }
  }, [setError]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setWrong(null);
    await run(async () => {
      try {
        const r = await api.login(email, password);
        if ('two_factor' in r) {
          setSecond(r);
          setPassword('');
          return;
        }
        await onSignedIn();
      } catch (err) {
        if (isApiError(err, 401)) {
          setWrong('both');
          // Most often the password was mistyped: the caret goes back to it, with it chosen to type over.
          requestAnimationFrame(() => passwordField.current?.select());
        }
        throw err;
      }
    });
  };

  /** Goes to the organization's identity provider; with several, the one of the email's domain. */
  const single = async () => {
    setError('');
    setWrong(null);
    if (sso === 'discover' && !email.trim()) {
      setError(t('login.sso.emailFirst'));
      setWrong('email');
      emailField.current?.focus();
      return;
    }
    await run(async () => {
      // Back to this page after the provider, as after a password: a session that ended on a dashboard opens it again.
      const { url } = await account.ssoStart(sso === 'discover' ? email.trim() : undefined, here());
      window.location.assign(url);
      // The page is leaving for the provider: the buttons stay busy until it does, so a second click starts nothing.
      await new Promise<never>(() => undefined);
    });
  };

  if (second) {
    return (
      <AuthFrame>
        <SecondStepCard step={second.two_factor} ticket={second.ticket} methods={second.methods} onSignedIn={onSignedIn} onRestart={() => setSecond(null)} />
      </AuthFrame>
    );
  }

  return (
    <AuthFrame>
      <form className="auth-card" onSubmit={(e) => void submit(e)}>
        <h1 className="auth-title">{t('login.title')}</h1>
        <p className="auth-lead">{t('login.subtitle')}</p>
        {sso && typeof sso === 'object' && (
          <>
            <button type="button" className="btn btn-sso" disabled={busy} onClick={() => void single()}>
              <Icon icon={KeyRound} />
              {t('login.sso', { name: sso.label })}
            </button>
            <p className="auth-or">
              <span>{t('login.or')}</span>
            </p>
          </>
        )}
        <label className="field">
          <span>{t('login.email')}</span>
          {/* The page is only this form: the email is where everyone starts typing. */}
          <input
            type="email"
            autoComplete="username"
            required
            autoFocus
            ref={emailField}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={wrong ? true : undefined}
            aria-describedby={wrong ? `${uid}-login-error` : undefined}
          />
        </label>
        <label className="field">
          <span>{t('login.password')}</span>
          <input
            type="password"
            autoComplete="current-password"
            required
            ref={passwordField}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={passwordWrong ? true : undefined}
            aria-describedby={passwordWrong ? `${uid}-login-error` : undefined}
          />
        </label>
        <ErrorText id={`${uid}-login-error`}>{error}</ErrorText>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? t('login.submitting') : t('login.submit')}
        </button>
        {/* Single sign-on by the email's domain comes after the password form, so the keys go email, password, sign in. */}
        {sso === 'discover' && (
          <>
            <p className="auth-or">
              <span>{t('login.or')}</span>
            </p>
            <button type="button" className="btn btn-sso" disabled={busy} onClick={() => void single()}>
              <Icon icon={KeyRound} />
              {t('login.sso.discover')}
            </button>
          </>
        )}
        {mail === true && (
          <Link href="/forgot" className="auth-fine">
            {t('login.forgotLink')}
          </Link>
        )}
        {mail === false && <p className="auth-fine">{t('login.forgot')}</p>}
      </form>
    </AuthFrame>
  );
}
