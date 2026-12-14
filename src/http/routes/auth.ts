import { auditPerson } from '../../audit.js';
import { log } from '../../log.js';
import { isUserError, UserError } from '../../errors.js';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Context } from 'hono';
import { acceptInvitation, allowResetRequest, createPasswordReset, readInvitation, readPasswordReset, resetPassword } from '../../access.js';
import { chosenLanguages, resetMail, trySend } from '../../mail.js';
import { openSession, SESSION_COOKIE, signIn, signOut } from '../../sessions.js';
import {
  enrollPasskeyOptions,
  enrollTicket,
  finishEnrollment,
  finishEnrollmentWithPasskey,
  finishWithCode,
  finishWithPasskey,
  startSecondStep,
  ticketPasskeyOptions,
} from '../../two-factor.js';
import { addressKey, Limiter } from '../../limiter.js';
import type { AuthOptions, InvitationView, RecoveryCodes, SecondStep, TwoFactorSetup } from '../../shared/api/access.js';
import {
  backPath,
  finishSaml,
  finishSso,
  keepSamlResponse,
  passwordAllowed,
  restartSaml,
  SSO_BACK_COOKIE,
  SSO_BROWSER_COOKIE,
  SSO_CALLBACK_PATH,
  SSO_STATE_MINUTES,
  ssoOption,
  startSso,
} from '../../sso.js';
import { MAX_RESPONSE_BYTES, SAML_ACS_PATH, SAML_FINISH_PATH, SAML_METADATA_PATH, serviceProviderMetadata } from '../../saml.js';
import { body, setSessionCookie, str, type ApiApp } from '../kit.js';
import type { RouteContext } from './context.js';

/** Single sign-ons started from one address in 15 minutes: each keeps a state for ten minutes. */
const SSO_STARTS = new Limiter('sso-start', 30, 15 * 60_000);

/** Signing in and out: password, two-step codes, single sign-on, SAML, a forgotten password and invitations. */
export function authRoutes(app: ApiApp, k: RouteContext) {
  const { services, options, db, secure, addressOf, from, signedIn, codeFailed, codeOf, passkeySite } = k;
  const ssoCookie = { httpOnly: true, sameSite: 'Lax', secure, path: '/api/auth/sso', maxAge: SSO_STATE_MINUTES * 60 } as const;
  /** Where a finished sign-in goes: the page it started from, once. */
  const backFrom = (c: Context) => {
    const back = backPath(getCookie(c, SSO_BACK_COOKIE)) ?? '/';
    deleteCookie(c, SSO_BACK_COOKIE, { path: '/api/auth/sso', secure });
    return back;
  };

  app.post('/api/auth/login', async (c) => {
    const b = await body(c);
    const email = typeof b['email'] === 'string' ? b['email'] : '';
    const password = typeof b['password'] === 'string' ? b['password'] : '';
    // A right password still does not open a session where the person's organization signs in only with its provider.
    const onlySso = async (userId: string, address: string) => {
      if (!(await passwordAllowed(db, userId, address))) {
        throw new UserError('Your organization signs in with single sign-on: use its button instead of a password.', 'forbidden', 'auth.sso_required');
      }
    };
    const wrong = (userId: string) => auditPerson(db, userId, { action: 'auth.sign_in_failed', details: { address: addressOf(c) ?? null } });
    const result = email && password ? await signIn(db, email, password, addressOf(c), onlySso, wrong, c.req.header('user-agent')) : null;
    if (!result) return c.json({ error: 'Wrong email or password.', code: 'auth.failed', params: {} }, 401);
    // The password was right; a code or a passkey (or setting one up) comes next, with this ticket.
    if ('twoFactor' in result) return c.json({ two_factor: result.twoFactor, ticket: result.ticket, methods: result.methods } satisfies SecondStep);
    setSessionCookie(c, result, secure);
    await signedIn(c, result.userId, 'password');
    return c.json({ ok: true });
  });

  // ---- two-step sign-in: the code after the password, or setting it up when the organization requires it ----

  const ticketOf = (b: Record<string, unknown>) => (typeof b['ticket'] === 'string' ? b['ticket'] : '');

  app.post('/api/auth/two-factor', async (c) => {
    const b = await body(c);
    const done = await finishWithCode(db, services.pool.box, ticketOf(b), codeOf(b), (userId, braked) => codeFailed(c, userId, braked));
    setSessionCookie(c, await openSession(db, done.userId, from(c)), secure);
    await signedIn(c, done.userId, 'two_factor');
    return c.json({ ok: true });
  });

  /** The second step with a passkey: what the browser needs, then what it signed. */
  app.post('/api/auth/passkey/options', async (c) => {
    return c.json(await ticketPasskeyOptions(db, passkeySite(c), ticketOf(await body(c))));
  });

  app.post('/api/auth/passkey/verify', async (c) => {
    const b = await body(c);
    const done = await finishWithPasskey(db, passkeySite(c), ticketOf(b), b['credential'], (userId, braked) => codeFailed(c, userId, braked));
    setSessionCookie(c, await openSession(db, done.userId, from(c)), secure);
    await signedIn(c, done.userId, 'passkey');
    return c.json({ ok: true });
  });

  /** Setting two-step sign-in up with a passkey where it is required: what the browser needs to create one, then the passkey created. */
  app.post('/api/auth/passkey/setup', async (c) => {
    return c.json(await enrollPasskeyOptions(db, passkeySite(c), ticketOf(await body(c))));
  });

  app.post('/api/auth/passkey/setup/confirm', async (c) => {
    const b = await body(c);
    const done = await finishEnrollmentWithPasskey(db, services.pool.box, passkeySite(c), ticketOf(b), b['credential'], b['name']);
    setSessionCookie(c, await openSession(db, done.userId, from(c)), secure);
    await signedIn(c, done.userId, 'passkey_setup');
    return c.json({ recovery_codes: done.recovery_codes } satisfies RecoveryCodes);
  });

  app.post('/api/auth/two-factor/setup', async (c) => {
    return c.json((await enrollTicket(db, services.pool.box, ticketOf(await body(c)))) satisfies TwoFactorSetup);
  });

  /** The first code turns it on and finishes the sign-in; the recovery codes come in this answer only. */
  app.post('/api/auth/two-factor/setup/confirm', async (c) => {
    const b = await body(c);
    const done = await finishEnrollment(db, services.pool.box, ticketOf(b), codeOf(b));
    setSessionCookie(c, await openSession(db, done.userId, from(c)), secure);
    await signedIn(c, done.userId, 'two_factor_setup');
    return c.json({ recovery_codes: done.recovery_codes } satisfies RecoveryCodes);
  });

  /**
   * Public: whether this installation sends email, so the sign-in page offers recovery, and its single sign-on; its
   * locale, and the interface language for people who have not chosen one when LOCALE sets it (null: the browser's).
   */
  app.get('/api/auth/options', async (c) => {
    return c.json({ mail: Boolean(options.mailer), locale: options.locale, language: options.localeChosen ? options.locale : null, sso: await ssoOption(db) } satisfies AuthOptions);
  });

  /**
   * Starts a single sign-on: the address of the organization's provider, for
   * the page to go to, and a cookie that ties the sign-in to this browser.
   * With an email, the provider of its domain. With `back`, a path of this
   * site, the person goes back there after signing in, not home.
   */
  app.post('/api/auth/sso/start', async (c) => {
    const from = addressOf(c);
    const wait = await SSO_STARTS.wait(db, from ? (addressKey(from) ?? 'unknown') : 'unknown');
    if (wait !== null) {
      return c.json({ error: 'Too many sign-ins started from here. Wait a few minutes.', code: 'sso.too_many' }, 429, { 'retry-after': String(wait) });
    }
    const b = await body(c);
    const started = await startSso(db, { email: str(b, 'email'), publicUrl: options.publicUrl });
    setCookie(c, SSO_BROWSER_COOKIE, started.browser, ssoCookie);
    const back = backPath(b['back']);
    if (back) setCookie(c, SSO_BACK_COOKIE, back, ssoCookie);
    else deleteCookie(c, SSO_BACK_COOKIE, { path: '/api/auth/sso', secure });
    return c.json({ url: started.url });
  });

  /**
   * Where the provider sends people back. A good sign-in opens a session and
   * goes back to the page it started from, or home; anything else goes back to the sign-in page, which says why
   * (by the error's code), so nothing of the provider's answer is shown raw.
   */
  app.get(SSO_CALLBACK_PATH, async (c) => {
    const back = (code: string) => c.redirect(`/login?sso=${encodeURIComponent(code)}`, 303);
    const browser = getCookie(c, SSO_BROWSER_COOKIE) ?? '';
    deleteCookie(c, SSO_BROWSER_COOKIE, { path: '/api/auth/sso', secure });
    const page = backFrom(c);
    c.header('referrer-policy', 'no-referrer');
    c.header('cache-control', 'no-store');
    // The person said no, or the provider could not sign them in.
    if (c.req.query('error')) return back(c.req.query('error') === 'access_denied' ? 'sso.denied' : 'sso.provider_error');
    try {
      const done = await finishSso(db, services.pool.box, {
        state: c.req.query('state') ?? '',
        code: c.req.query('code') ?? '',
        browser,
        publicUrl: options.publicUrl,
      });
      setSessionCookie(c, await openSession(db, done.userId, from(c)), secure);
      await signedIn(c, done.userId, 'sso');
      return c.redirect(page, 303);
    } catch (err) {
      if (isUserError(err)) return back(err.code ?? 'sso.failed');
      log.error('sso', 'Single sign-on failed', err);
      return back('sso.failed');
    }
  });

  /**
   * Where a SAML provider posts its answer, from its own site. The answer
   * waits for the browser that started the sign-in, which comes next with its
   * cookie (a post from another site does not carry it). An answer to no
   * sign-in started here starts one with the provider it names.
   */
  app.post(SAML_ACS_PATH, async (c) => {
    const back = (code: string) => c.redirect(`/login?sso=${encodeURIComponent(code)}`, 303);
    c.header('referrer-policy', 'no-referrer');
    c.header('cache-control', 'no-store');
    try {
      if (Number(c.req.header('content-length') ?? 0) > MAX_RESPONSE_BYTES * 2) return back('sso.bad_token');
      const form = await c.req.parseBody();
      const response = typeof form['SAMLResponse'] === 'string' ? form['SAMLResponse'] : '';
      const relayState = typeof form['RelayState'] === 'string' ? form['RelayState'] : '';
      if (!response || response.length > MAX_RESPONSE_BYTES) return back('sso.bad_token');
      if (await keepSamlResponse(db, { relayState, response })) return c.redirect(`${SAML_FINISH_PATH}?state=${encodeURIComponent(relayState)}`, 303);
      // An answer to no sign-in starts one: the same brake as starting one here.
      const from = addressOf(c);
      if (!(await SSO_STARTS.take(db, from ? (addressKey(from) ?? 'unknown') : 'unknown'))) return back('sso.too_many');
      const started = await restartSaml(db, { response, publicUrl: options.publicUrl });
      if (!started) return back('sso.expired');
      setCookie(c, SSO_BROWSER_COOKIE, started.browser, ssoCookie);
      return c.redirect(started.url, 303);
    } catch (err) {
      if (isUserError(err)) return back(err.code ?? 'sso.failed');
      log.error('sso', 'Single sign-on failed', err);
      return back('sso.failed');
    }
  });

  /** The browser that started a SAML sign-in, with its cookie: the provider's answer is checked, and a session opened. */
  app.get(SAML_FINISH_PATH, async (c) => {
    const back = (code: string) => c.redirect(`/login?sso=${encodeURIComponent(code)}`, 303);
    const browser = getCookie(c, SSO_BROWSER_COOKIE) ?? '';
    deleteCookie(c, SSO_BROWSER_COOKIE, { path: '/api/auth/sso', secure });
    const page = backFrom(c);
    c.header('referrer-policy', 'no-referrer');
    c.header('cache-control', 'no-store');
    try {
      const done = await finishSaml(db, { state: c.req.query('state') ?? '', browser, publicUrl: options.publicUrl });
      setSessionCookie(c, await openSession(db, done.userId, from(c)), secure);
      await signedIn(c, done.userId, 'saml');
      return c.redirect(page, 303);
    } catch (err) {
      if (isUserError(err)) return back(err.code ?? 'sso.failed');
      log.error('sso', 'Single sign-on failed', err);
      return back('sso.failed');
    }
  });

  /** The installation as a SAML service provider: its entity id, where answers go, the NameID it prefers. Providers read it to set it up. */
  app.get(SAML_METADATA_PATH, (c) => {
    c.header('content-type', 'application/samlmetadata+xml; charset=utf-8');
    c.header('cache-control', 'public, max-age=3600');
    return c.body(serviceProviderMetadata(options.publicUrl));
  });

  /** Always answers the same, so it does not reveal who has an account. */
  app.post('/api/auth/forgot', async (c) => {
    const email = (str(await body(c), 'email') ?? '').trim().toLowerCase();
    if (!options.mailer) return c.json({ ok: true, mail: false });
    // The brakes do not depend on whether the person exists, so waiting for them reveals nothing.
    const allowed = Boolean(email) && (await allowResetRequest(db, email, addressOf(c)));
    if (allowed) {
      // Not awaited: the answer takes the same time whether or not the person exists.
      void (async () => {
        try {
          const reset = await createPasswordReset(db, email);
          if (reset) {
            await trySend(
              options.mailer,
              resetMail(
                { to: reset.email, url: `${options.publicUrl}/reset/${reset.token}`, expiresAt: reset.expiresAt },
                { locale: options.locale, timeZone: services.timeZone, language: (await chosenLanguages(db, [reset.email])).get(reset.email.toLowerCase()) },
              ),
            );
          }
        } catch (err) {
          log.error('auth', 'Sending a password link failed', err);
        }
      })();
    }
    return c.json({ ok: true, mail: true });
  });

  app.get('/api/auth/reset/:token', async (c) => {
    const found = await readPasswordReset(db, c.req.param('token'));
    if (!found) return c.json({ error: 'This link does not work anymore. Ask for a new one.', code: 'reset.invalid', params: {} }, 404);
    return c.json({ email: found.email });
  });

  app.post('/api/auth/reset', async (c) => {
    const b = await body(c);
    const done = await resetPassword(db, str(b, 'token') ?? '', str(b, 'password') ?? '');
    // In each of their organizations' logs: a way in changed by whoever had the link.
    await auditPerson(db, done.userId, { action: 'password.reset', details: { address: addressOf(c) ?? null } });
    return c.json({ ok: true, email: done.email });
  });

  app.get('/api/invitations/:token', async (c) => {
    const inv = await readInvitation(db, c.req.param('token'));
    if (!inv) return c.json({ error: 'This invitation does not exist or was withdrawn.', code: 'invitation.gone', params: {} }, 404);
    const s = c.get('session');
    return c.json({
      email: inv.email,
      kind: inv.kind,
      role: inv.role,
      team: inv.team,
      organization: inv.organization,
      invited_by: inv.invitedBy,
      expires_at: inv.expiresAt,
      status: inv.status,
      account_exists: inv.accountExists,
      sso_required: inv.ssoRequired,
      signed_in_as: s?.email ?? null,
    } satisfies InvitationView);
  });

  app.post('/api/invitations/:token/accept', async (c) => {
    const s = c.get('session');
    const b = await body(c);
    if (s) {
      await acceptInvitation(db, c.req.param('token'), { userId: s.userId, email: s.email });
      return c.json({ ok: true });
    }
    const done = await acceptInvitation(db, c.req.param('token'), { name: str(b, 'name') ?? '', password: str(b, 'password') });
    // Single sign-on only: the account is made, and the person signs in at the provider (the page sends them there).
    if (done.sso) return c.json({ ok: true, sso: true });
    // Joining an organization that requires two-step sign-in: setting it up comes before the first session.
    const second = await startSecondStep(db, done.userId);
    if (second) return c.json(second satisfies SecondStep);
    setSessionCookie(c, await openSession(db, done.userId, from(c)), secure);
    await signedIn(c, done.userId, 'invitation');
    return c.json({ ok: true });
  });

  app.post('/api/auth/logout', async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) await signOut(db, token);
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });
}
