import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { InvitationView } from '../../web/src/api';
import { t } from '../../web/src/i18n';
import { AcceptInvitation, ForgotPassword, ResetPassword } from '../../web/src/pages/Account';
import { Login } from '../../web/src/pages/Login';
import { PasswordSection } from '../../web/src/pages/PasswordSection';
import { RecoveryCodes } from '../../web/src/pages/TwoFactorSignIn';
import { Fail, fakeServer } from './fake-server';

/** The pages around an account: signing in, a forgotten password, its link, an invitation, and changing the password. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

const PASSWORD = 'a long password';

describe('the sign-in page', () => {
  it('points both fields to the error after a wrong email or password', async () => {
    fakeServer({
      'GET /api/auth/options': () => ({ mail: false, locale: 'en-US', sso: null }),
      'POST /api/auth/login': () => new Fail(401, 'Wrong email or password.', 'auth.failed'),
    });
    render(<Login onSignedIn={async () => undefined} />);
    const user = userEvent.setup({ delay: null });
    await user.type(await screen.findByLabelText(t('login.email')), 'ana@demo.com');
    await user.type(screen.getByLabelText(t('login.password')), 'wrong');
    await user.click(screen.getByRole('button', { name: t('login.submit') }));
    const error = await screen.findByText(t('login.failed'));
    const id = error.closest('[id]')!.id;
    expect(id).toBeTruthy();
    for (const label of [t('login.email'), t('login.password')]) {
      const field = screen.getByLabelText(label);
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(field.getAttribute('aria-describedby')).toBe(id);
    }
  });

  it('comes back to the page it was on after single sign-on', async () => {
    window.history.replaceState(null, '', '/d/sales?tab=north#top');
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const server = fakeServer({
      'GET /api/auth/options': () => ({ mail: false, locale: 'en-US', sso: { label: 'Company login' } }),
      'POST /api/auth/sso/start': () => ({ url: 'https://idp.example/authorize' }),
    });
    render(<Login onSignedIn={async () => undefined} />);
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('button', { name: t('login.sso', { name: 'Company login' }) }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://idp.example/authorize'));
    expect(server.to('POST /api/auth/sso/start')[0]!.body).toEqual({ back: '/d/sales?tab=north#top' });
  });
});

describe('a forgotten password', () => {
  it('sends the link, or says this installation sends no email', async () => {
    let mail = true;
    const server = fakeServer({ 'POST /api/auth/forgot': () => ({ ok: true, mail }) });
    const user = userEvent.setup({ delay: null });
    const { unmount } = render(<ForgotPassword />);
    await user.type(screen.getByLabelText(t('login.email')), 'ana@demo.com');
    await user.click(screen.getByRole('button', { name: t('forgot.submit') }));
    expect((await screen.findByRole('status')).textContent).toBe(t('forgot.sent', { email: 'ana@demo.com' }));
    expect(server.to('POST /api/auth/forgot')[0]!.body).toEqual({ email: 'ana@demo.com' });
    unmount();
    mail = false;
    render(<ForgotPassword />);
    await user.type(screen.getByLabelText(t('login.email')), 'ana@demo.com');
    await user.click(screen.getByRole('button', { name: t('forgot.submit') }));
    expect((await screen.findByRole('status')).textContent).toBe(t('forgot.noMail'));
  });
});

describe('a password link', () => {
  it('says when the link is no good, with a way to ask for another', async () => {
    fakeServer({ 'GET /api/auth/reset/old': () => new Fail(404, 'This link does not work.', 'reset.gone') });
    render(<ResetPassword token="old" onDone={async () => undefined} />);
    expect(await screen.findByText(t('reset.invalid'))).toBeTruthy();
    expect(screen.getByRole('link', { name: t('reset.again') }).getAttribute('href')).toBe('/forgot');
  });

  it('tries again after a failed read, asks for the same password twice, and sets it', async () => {
    let fail = true;
    const server = fakeServer({
      'GET /api/auth/reset/tok': () => (fail ? new Fail(503, 'The server is busy.') : { email: 'ana@demo.com' }),
      'POST /api/auth/reset': () => ({ ok: true, email: 'ana@demo.com' }),
    });
    const onDone = vi.fn(async () => undefined);
    render(<ResetPassword token="tok" onDone={onDone} />);
    const user = userEvent.setup({ delay: null });
    await screen.findByText('The server is busy.');
    fail = false;
    await user.click(screen.getByRole('button', { name: t('common.retry') }));
    await screen.findByText(t('reset.for', { email: 'ana@demo.com' }));
    await user.type(screen.getByLabelText(t('reset.password')), PASSWORD);
    await user.type(screen.getByLabelText(t('reset.repeat')), `${PASSWORD}!`);
    await user.click(screen.getByRole('button', { name: t('reset.submit') }));
    expect(screen.getByText(t('reset.mismatch'))).toBeTruthy();
    expect(server.to('POST /api/auth/reset')).toHaveLength(0);
    await user.clear(screen.getByLabelText(t('reset.repeat')));
    await user.type(screen.getByLabelText(t('reset.repeat')), PASSWORD);
    await user.click(screen.getByRole('button', { name: t('reset.submit') }));
    expect((await screen.findByRole('status')).textContent).toBe(t('reset.done'));
    expect(server.to('POST /api/auth/reset')[0]!.body).toEqual({ token: 'tok', password: PASSWORD });
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

describe('an invitation', () => {
  const invitation = (over: Partial<InvitationView> = {}): InvitationView => ({
    email: 'nina@demo.com',
    kind: 'team',
    role: 'viewer',
    team: 'Sales',
    organization: 'Demo',
    invited_by: 'Ana',
    expires_at: '2026-12-20T00:00:00Z',
    status: 'open',
    account_exists: false,
    sso_required: false,
    signed_in_as: null,
    ...over,
  });

  it('says when it was used, or when it expired', async () => {
    let inv = invitation({ status: 'used' });
    fakeServer({ 'GET /api/invitations/tok': () => inv });
    const { unmount } = render(<AcceptInvitation token="tok" onJoined={async () => undefined} />);
    expect(await screen.findByText(t('invite.used'))).toBeTruthy();
    unmount();
    inv = invitation({ status: 'expired' });
    render(<AcceptInvitation token="tok" onJoined={async () => undefined} />);
    expect(await screen.findByText(t('invite.expired', { inviter: 'Ana' }))).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('reads again after a failed read, and says when it does not exist', async () => {
    let answer: 'busy' | 'gone' = 'busy';
    fakeServer({
      'GET /api/invitations/tok': () => (answer === 'busy' ? new Fail(503, 'The server is busy.') : new Fail(404, 'This invitation does not exist or was withdrawn.', 'invitation.gone')),
    });
    render(<AcceptInvitation token="tok" onJoined={async () => undefined} />);
    const user = userEvent.setup({ delay: null });
    await screen.findByText('The server is busy.');
    answer = 'gone';
    await user.click(screen.getByRole('button', { name: t('common.retry') }));
    expect(await screen.findByText(t('invite.invalid'))).toBeTruthy();
  });

  it('asks someone signed in as another person to sign out, then reads it again', async () => {
    let signedIn: string | null = 'luis@demo.com';
    const server = fakeServer({
      'GET /api/invitations/tok': () => invitation({ account_exists: true, signed_in_as: signedIn }),
      'POST /api/auth/logout': () => {
        signedIn = null;
        return { ok: true };
      },
      'GET /api/auth/options': () => ({ mail: true, locale: 'en-US', sso: null }),
    });
    const onSignedOut = vi.fn();
    render(<AcceptInvitation token="tok" onJoined={async () => undefined} onSignedOut={onSignedOut} />);
    const user = userEvent.setup({ delay: null });
    await screen.findByText(t('invite.wrongAccount', { current: 'luis@demo.com', email: 'nina@demo.com' }));
    await user.click(screen.getByRole('button', { name: t('nav.signOut') }));
    await screen.findByText(t('invite.signInFirst'));
    expect(onSignedOut).toHaveBeenCalledTimes(1);
    expect(server.to('GET /api/invitations/tok')).toHaveLength(2);
  });

  it('accepts for someone signed in as the invited person', async () => {
    const server = fakeServer({
      'GET /api/invitations/tok': () => invitation({ account_exists: true, signed_in_as: 'nina@demo.com' }),
      'POST /api/invitations/tok/accept': () => ({ ok: true }),
    });
    const onJoined = vi.fn(async () => undefined);
    render(<AcceptInvitation token="tok" onJoined={onJoined} />);
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('button', { name: t('invite.accept') }));
    await waitFor(() => expect(onJoined).toHaveBeenCalledTimes(1));
    expect(server.to('POST /api/invitations/tok/accept')[0]!.body).toEqual({});
  });

  it('sends a forgotten password to the administrator when the installation sends no email', async () => {
    fakeServer({
      'GET /api/invitations/tok': () => invitation({ account_exists: true, signed_in_as: null }),
      'GET /api/auth/options': () => ({ mail: false, locale: 'en-US', sso: null }),
    });
    render(<AcceptInvitation token="tok" onJoined={async () => undefined} />);
    expect(await screen.findByText(t('login.forgot'))).toBeTruthy();
    expect(screen.queryByRole('link', { name: t('login.forgotLink') })).toBeNull();
  });

  it('signs an existing account in, with its second step, then offers to accept', async () => {
    let signedIn: string | null = null;
    const server = fakeServer({
      'GET /api/invitations/tok': () => invitation({ account_exists: true, signed_in_as: signedIn }),
      'GET /api/auth/options': () => ({ mail: true, locale: 'en-US', sso: null }),
      'POST /api/auth/login': (r) =>
        (r.body as { password: string }).password === PASSWORD ? { two_factor: 'code', ticket: 'ticket-0123456789abcdefghij' } : new Fail(401, 'Wrong email or password.', 'auth.failed'),
      'POST /api/auth/two-factor': () => {
        signedIn = 'nina@demo.com';
        return { ok: true };
      },
    });
    render(<AcceptInvitation token="tok" onJoined={async () => undefined} />);
    const user = userEvent.setup({ delay: null });
    await screen.findByText(t('invite.signInFirst'));
    // Without single sign-on here, only the password; with email, a forgotten one is reset by mail.
    expect(screen.queryByRole('button', { name: t('login.sso.discover') })).toBeNull();
    expect(await screen.findByRole('link', { name: t('login.forgotLink') })).toBeTruthy();
    await user.type(screen.getByLabelText(t('login.password')), 'wrong');
    await user.click(screen.getByRole('button', { name: t('login.submit') }));
    expect(await screen.findByText(t('login.failed'))).toBeTruthy();
    await user.clear(screen.getByLabelText(t('login.password')));
    await user.type(screen.getByLabelText(t('login.password')), PASSWORD);
    await user.click(screen.getByRole('button', { name: t('login.submit') }));
    await user.type(await screen.findByLabelText(t('tf.code')), '123456');
    await user.click(screen.getByRole('button', { name: t('tf.code.submit') }));
    expect(await screen.findByRole('button', { name: t('invite.accept') })).toBeTruthy();
    expect(server.to('POST /api/auth/login')[1]!.body).toEqual({ email: 'nina@demo.com', password: PASSWORD });
  });

  it('offers single sign-on to an existing account, and comes back to the invitation', async () => {
    window.history.replaceState(null, '', '/invite/tok');
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const server = fakeServer({
      'GET /api/invitations/tok': () => invitation({ account_exists: true }),
      'GET /api/auth/options': () => ({ mail: true, locale: 'en-US', sso: 'discover' }),
      'POST /api/auth/sso/start': () => ({ url: 'https://idp.demo/authorize' }),
    });
    render(<AcceptInvitation token="tok" onJoined={async () => undefined} />);
    const user = userEvent.setup({ delay: null });
    expect(await screen.findByText(t('invite.ssoInstead'))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: t('login.sso.discover') }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://idp.demo/authorize'));
    expect(server.to('POST /api/auth/sso/start')[0]!.body).toEqual({ email: 'nina@demo.com', back: '/invite/tok' });
  });

  it('makes a new account, and sets up two-step sign-in where the organization asks for it', async () => {
    const server = fakeServer({
      'GET /api/invitations/tok': () => invitation(),
      'POST /api/invitations/tok/accept': () => ({ two_factor: 'enroll', ticket: 'ticket-0123456789abcdefghij' }),
      'POST /api/auth/two-factor/setup': () => ({ secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/x', qr_svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' }),
      'POST /api/auth/two-factor/setup/confirm': () => ({ recovery_codes: ['abcd-ef00'] }),
    });
    const onJoined = vi.fn(async () => undefined);
    render(<AcceptInvitation token="tok" onJoined={onJoined} />);
    const user = userEvent.setup({ delay: null });
    await screen.findByText(t('invite.newAccount', { email: 'nina@demo.com' }));
    await user.type(screen.getByLabelText(t('invite.name')), 'Nina');
    await user.type(screen.getByLabelText(t('reset.password')), PASSWORD);
    await user.type(screen.getByLabelText(t('reset.repeat')), PASSWORD);
    await user.click(screen.getByRole('button', { name: t('invite.create') }));
    // The sign-in waits a few minutes for it: the card says how many.
    expect((await screen.findByText(t('tf.enroll.required', { minutes: 5 }))).textContent).toContain('5 minutes');
    expect(server.to('POST /api/invitations/tok/accept')[0]!.body).toEqual({ name: 'Nina', password: PASSWORD });
    await user.type(await screen.findByLabelText(t('tf.codeApp')), '654321');
    await user.click(screen.getByRole('button', { name: t('tf.enroll.confirm') }));
    await user.click(await screen.findByRole('button', { name: t('tf.recovery.done') }));
    await waitFor(() => expect(onJoined).toHaveBeenCalledTimes(1));
  });
});

describe('the recovery codes', () => {
  it('are saved as a file from a link in the page, whose address lives on after the click', async () => {
    const made: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      made.push(b as Blob);
      return 'blob:codes';
    });
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const clicked: { name: string; inPage: boolean }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ name: this.download, inPage: this.isConnected });
    });
    render(<RecoveryCodes codes={['abcd-ef01', 'abcd-ef02']} onDone={() => undefined} />);
    const user = userEvent.setup({ delay: null });
    await user.click(screen.getByRole('button', { name: t('tf.recovery.save') }));
    expect(clicked).toEqual([{ name: 'recovery-codes.txt', inPage: true }]);
    expect(revoke).not.toHaveBeenCalled();
    expect(await made[0]!.text()).toBe('abcd-ef01\nabcd-ef02\n');
  });
});

describe('changing one’s password', () => {
  it('says why there is none to change for someone who signs in with the organization', async () => {
    fakeServer({ 'GET /api/me/password': () => ({ has_password: true, allowed: false }) });
    render(<PasswordSection />);
    expect(await screen.findByText(t('password.ssoOnly'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('password.change') })).toBeNull();
  });

  it('asks for the new one twice, says when the current one is wrong, and tells the page it changed', async () => {
    const server = fakeServer({
      'GET /api/me/password': () => ({ has_password: true, allowed: true }),
      'POST /api/me/password': (r) =>
        (r.body as { current: string }).current === 'old password' ? { ok: true } : new Fail(400, 'The current password is not right.', 'password.wrong'),
    });
    const onChanged = vi.fn();
    render(<PasswordSection onChanged={onChanged} />);
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('button', { name: t('password.change') }));
    await user.type(screen.getByLabelText(t('password.current')), 'not it');
    await user.type(screen.getByLabelText(t('reset.password')), PASSWORD);
    await user.type(screen.getByLabelText(t('reset.repeat')), 'something else');
    await user.click(screen.getByRole('button', { name: t('password.change') }));
    expect(screen.getByText(t('reset.mismatch'))).toBeTruthy();
    expect(screen.getByLabelText(t('reset.repeat')).getAttribute('aria-invalid')).toBe('true');
    expect(server.to('POST /api/me/password')).toHaveLength(0);
    await user.clear(screen.getByLabelText(t('reset.repeat')));
    await user.type(screen.getByLabelText(t('reset.repeat')), PASSWORD);
    await user.click(screen.getByRole('button', { name: t('password.change') }));
    expect(await screen.findByText('The current password is not right.')).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
    await user.clear(screen.getByLabelText(t('password.current')));
    await user.type(screen.getByLabelText(t('password.current')), 'old password');
    await user.click(screen.getByRole('button', { name: t('password.change') }));
    expect(await screen.findByText(t('password.changed'))).toBeTruthy();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(server.to('POST /api/me/password').at(-1)!.body).toEqual({ current: 'old password', password: PASSWORD });
  });
});
