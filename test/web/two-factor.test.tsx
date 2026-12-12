import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TwoFactorStatus } from '../../web/src/api';
import { t } from '../../web/src/i18n';
import { Login } from '../../web/src/pages/Login';
import { SecurityPage } from '../../web/src/pages/TwoFactor';
import { formatDate } from '../../web/src/ui';
import { Fail, fakeServer } from './fake-server';

/** Two-step sign-in in the web app: the code after the password, setting it up, and the person's Security page. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29"><path d="M4 4h1v1h-1z"/></svg>';
const setup = { secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', uri: 'otpauth://totp/x', qr_svg: SVG };
const codes = Array.from({ length: 10 }, (_, i) => `abcd-ef${String(i).padStart(2, '2')}`);

describe('signing in', () => {
  it('asks for a code after a right password, and signs in with it', async () => {
    const server = fakeServer({
      'GET /api/auth/options': () => ({ mail: true, locale: 'en-US', sso: null }),
      'POST /api/auth/login': () => ({ two_factor: 'code', ticket: 'ticket-0123456789abcdefghij', methods: ['app'] }),
      'POST /api/auth/two-factor': (req) =>
        (req.body as { code: string }).code === '123456' ? { ok: true } : new Fail(400, 'That code does not match.', 'two_factor.wrong_code'),
    });
    const signedIn = vi.fn(async () => undefined);
    render(<Login onSignedIn={signedIn} />);
    const user = userEvent.setup({ delay: null });
    await user.type(await screen.findByLabelText(t('login.email')), 'ana@demo.com');
    await user.type(screen.getByLabelText(t('login.password')), 'a password');
    await user.click(screen.getByRole('button', { name: t('login.submit') }));
    await screen.findByRole('heading', { name: t('tf.code.title') });
    expect(signedIn).not.toHaveBeenCalled();
    expect(screen.getByText(t('tf.code.recoveryHint'))).toBeTruthy();
    await user.type(screen.getByLabelText(t('tf.code')), '000000');
    await user.click(screen.getByRole('button', { name: t('tf.code.submit') }));
    await screen.findByText('That code does not match.');
    await user.clear(screen.getByLabelText(t('tf.code')));
    await user.type(screen.getByLabelText(t('tf.code')), '123456');
    await user.click(screen.getByRole('button', { name: t('tf.code.submit') }));
    await waitFor(() => expect(signedIn).toHaveBeenCalledTimes(1));
    expect(server.to('POST /api/auth/two-factor').at(-1)!.body).toEqual({ ticket: 'ticket-0123456789abcdefghij', code: '123456' });
  });

  it('sets it up first where the organization requires it, then shows the recovery codes once', async () => {
    fakeServer({
      'GET /api/auth/options': () => ({ mail: false, locale: 'en-US', sso: null }),
      'POST /api/auth/login': () => ({ two_factor: 'enroll', ticket: 'ticket-0123456789abcdefghij', methods: [] }),
      'POST /api/auth/two-factor/setup': () => setup,
      'POST /api/auth/two-factor/setup/confirm': () => ({ recovery_codes: codes }),
    });
    const signedIn = vi.fn(async () => undefined);
    render(<Login onSignedIn={signedIn} />);
    const user = userEvent.setup({ delay: null });
    await user.type(await screen.findByLabelText(t('login.email')), 'luis@demo.com');
    await user.type(screen.getByLabelText(t('login.password')), 'a password');
    await user.click(screen.getByRole('button', { name: t('login.submit') }));
    await screen.findByText(t('tf.enroll.required', { minutes: 5 }));
    const qr = (await screen.findByRole('img', { name: t('tf.enroll.qrAlt') })) as HTMLImageElement;
    expect(qr.src).toBe(`data:image/svg+xml;base64,${btoa(SVG)}`);
    // The key in groups of four, to type in an app on this computer.
    expect(screen.getByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).toBeTruthy();
    await user.type(screen.getByLabelText(t('tf.codeApp')), '654321');
    await user.click(screen.getByRole('button', { name: t('tf.enroll.confirm') }));
    await screen.findByText(t('tf.recovery.intro'));
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(codes);
    expect(signedIn).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: t('tf.recovery.done') }));
    await waitFor(() => expect(signedIn).toHaveBeenCalledTimes(1));
  });
});

describe('SecurityPage', () => {
  it('turns it on, shows the recovery codes, and then says it is on', async () => {
    let status: TwoFactorStatus = { enabled: false, app_since: null, passkeys: [], required: false, recovery_left: 0 };
    const server = fakeServer({
      'GET /api/me/two-factor': () => status,
      'POST /api/me/two-factor/setup': () => setup,
      'POST /api/me/two-factor/confirm': () => {
        status = { enabled: true, app_since: new Date().toISOString(), passkeys: [], required: false, recovery_left: 10 };
        return { recovery_codes: codes };
      },
      'POST /api/me/two-factor/off': () => {
        status = { enabled: false, app_since: null, passkeys: [], required: false, recovery_left: 0 };
        return { ok: true };
      },
    });
    render(<SecurityPage />);
    const user = userEvent.setup({ delay: null });
    await screen.findByText(t('tf.page.off'));
    // Without passkeys in this browser, the page says so instead of offering one.
    expect(screen.getByText(t('tf.passkey.unsupported'))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: t('tf.app.setup') }));
    await user.type(await screen.findByLabelText(t('tf.codeApp')), '654321');
    await user.click(screen.getByRole('button', { name: t('tf.enroll.confirm') }));
    await user.click(await screen.findByRole('button', { name: t('tf.recovery.done') }));
    await screen.findByText(t('tf.page.on'));
    expect(screen.getByText(t('tf.page.turnedOn'))).toBeTruthy();
    expect(screen.getByText(t('tf.page.recoveryLeft', { n: 10 }))).toBeTruthy();
    expect(screen.getByText(t('tf.app.on', { when: formatDate(status.app_since!) }))).toBeTruthy();
    // Removing the app asks for a code.
    await user.click(screen.getByRole('button', { name: t('tf.app.remove') }));
    await user.type(screen.getByLabelText(t('tf.code')), '111111');
    await user.click(screen.getByRole('button', { name: t('tf.app.remove') }));
    await screen.findByText(t('tf.page.off'));
    expect(screen.getByText(t('tf.page.turnedOff'))).toBeTruthy();
    expect(server.to('POST /api/me/two-factor/off')[0]!.body).toEqual({ code: '111111' });
  });

  it('reads the open sessions again after turning it on or changing the password, which end some', async () => {
    let status: TwoFactorStatus = { enabled: false, app_since: null, passkeys: [], required: false, recovery_left: 0 };
    const session = (id: string, current = false) => ({ id, current, device: `Browser ${id}`, address: null, created_at: '2026-12-01T00:00:00Z', last_seen_at: '2026-12-10T00:00:00Z' });
    let sessions = [session('a', true), session('b')];
    const server = fakeServer({
      'GET /api/me/two-factor': () => status,
      'POST /api/me/two-factor/setup': () => setup,
      'POST /api/me/two-factor/confirm': () => {
        status = { enabled: true, app_since: new Date().toISOString(), passkeys: [], required: false, recovery_left: 10 };
        sessions = [session('a', true)];
        return { recovery_codes: codes };
      },
      'GET /api/me/password': () => ({ has_password: true, allowed: true }),
      'POST /api/me/password': () => {
        sessions = [session('c', true)];
        return { ok: true };
      },
      'GET /api/me/sessions': () => ({ sessions }),
    });
    render(<SecurityPage />);
    const user = userEvent.setup({ delay: null });
    await screen.findByText('Browser b');
    await user.click(await screen.findByRole('button', { name: t('tf.app.setup') }));
    await user.type(await screen.findByLabelText(t('tf.codeApp')), '654321');
    await user.click(screen.getByRole('button', { name: t('tf.enroll.confirm') }));
    await user.click(await screen.findByRole('button', { name: t('tf.recovery.done') }));
    await waitFor(() => expect(screen.queryByText('Browser b')).toBeNull());
    await user.click(screen.getByRole('button', { name: t('password.change') }));
    await user.type(screen.getByLabelText(t('password.current')), 'old password');
    await user.type(screen.getByLabelText(t('reset.password')), 'a long password');
    await user.type(screen.getByLabelText(t('reset.repeat')), 'a long password');
    await user.click(screen.getByRole('button', { name: t('password.change') }));
    // The session this browser had ended with the new password: its new one is "this one" now.
    await screen.findByText('Browser c');
    expect(screen.queryByText('Browser a')).toBeNull();
    expect(server.to('GET /api/me/sessions').length).toBeGreaterThanOrEqual(3);
  });

  it('offers to read again what could not be read, and clears the error once it reads', async () => {
    let fail = true;
    fakeServer({
      'GET /api/me/two-factor': () => (fail ? new Fail(503, 'The server is busy.') : { enabled: false, app_since: null, passkeys: [], required: false, recovery_left: 0 }),
      'GET /api/me/password': () => (fail ? new Fail(503, 'The server is busy.') : { has_password: true, allowed: true }),
    });
    render(<SecurityPage />);
    const user = userEvent.setup({ delay: null });
    await waitFor(() => expect(screen.getAllByText('The server is busy.')).toHaveLength(2));
    fail = false;
    for (const retry of screen.getAllByRole('button', { name: t('common.retry') })) await user.click(retry);
    await screen.findByText(t('tf.page.off'));
    await waitFor(() => expect(screen.queryByText('The server is busy.')).toBeNull());
  });

  it('offers no way to turn it off where the organization requires it', async () => {
    fakeServer({ 'GET /api/me/two-factor': () => ({ enabled: true, app_since: new Date().toISOString(), passkeys: [], required: true, recovery_left: 1 }) });
    render(<SecurityPage />);
    await screen.findByText(t('tf.page.required'));
    expect(screen.queryByRole('button', { name: t('tf.app.remove') })).toBeNull();
    // Few recovery codes left: said in the warning colour.
    // Few codes left: the warning colour, with its sign.
    const left = screen.getByText(t('tf.page.recoveryLeft', { n: 1 })).closest('p')!;
    expect(left.className).toContain('schedule-error');
    expect(left.querySelector('svg')).not.toBeNull();
  });
});

// ---- passkeys, with a browser that has them ----------------------------------------

const bytes = (...n: number[]) => new Uint8Array(n).buffer;
/** What navigator.credentials gives back, as a browser would: binary parts as ArrayBuffers. */
const created = { id: 'AQID', rawId: bytes(1, 2, 3), type: 'public-key', response: { clientDataJSON: bytes(4), attestationObject: bytes(5), getTransports: () => ['internal'] } };
const used = { id: 'AQID', rawId: bytes(1, 2, 3), type: 'public-key', response: { clientDataJSON: bytes(4), authenticatorData: bytes(6), signature: bytes(7), userHandle: null } };
const createdJson = { id: 'AQID', rawId: 'AQID', type: 'public-key', response: { clientDataJSON: 'BA', attestationObject: 'BQ', transports: ['internal'] } };
const usedJson = { id: 'AQID', rawId: 'AQID', type: 'public-key', response: { clientDataJSON: 'BA', authenticatorData: 'Bg', signature: 'Bw', userHandle: null } };
const requestOptions = { challenge: 'AAEC', rpId: 'localhost', allowCredentials: [{ type: 'public-key', id: 'AQID' }], userVerification: 'discouraged', timeout: 300000 };
const creationOptions = {
  challenge: 'AAEC',
  rp: { id: 'localhost', name: 'Statzy' },
  user: { id: 'AQID', name: 'ana@demo.com', displayName: 'Ana' },
  pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
  excludeCredentials: [],
  attestation: 'none',
};

/** A browser with passkeys: navigator.credentials answers with the credentials above, or fails as a closed prompt does. */
function withPasskeys(answer: { create?: () => Promise<unknown>; get?: () => Promise<unknown> } = {}) {
  vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() {});
  const create = vi.fn(answer.create ?? (async () => created));
  const get = vi.fn(answer.get ?? (async () => used));
  Object.defineProperty(navigator, 'credentials', { value: { create, get }, configurable: true });
  return { create, get };
}
afterEach(() => {
  Reflect.deleteProperty(navigator, 'credentials');
});

describe('passkeys', () => {
  it('sign in after the password: the browser signs the challenge, a closed prompt says so calmly', async () => {
    let closed = true;
    const browser = withPasskeys({ get: async () => (closed ? Promise.reject(new DOMException('closed', 'NotAllowedError')) : used) });
    const server = fakeServer({
      'GET /api/auth/options': () => ({ mail: true, locale: 'en-US', sso: null }),
      'POST /api/auth/login': () => ({ two_factor: 'code', ticket: 'ticket-0123456789abcdefghij', methods: ['passkey'] }),
      'POST /api/auth/passkey/options': () => requestOptions,
      'POST /api/auth/passkey/verify': () => ({ ok: true }),
    });
    const signedIn = vi.fn(async () => undefined);
    render(<Login onSignedIn={signedIn} />);
    const user = userEvent.setup({ delay: null });
    await user.type(await screen.findByLabelText(t('login.email')), 'ana@demo.com');
    await user.type(screen.getByLabelText(t('login.password')), 'a password');
    await user.click(screen.getByRole('button', { name: t('login.submit') }));
    await screen.findByText(t('tf.code.leadPasskey'));
    // No app: what can be typed is a recovery code.
    expect(screen.getByLabelText(t('tf.codeRecovery'))).toBeTruthy();
    expect(screen.getByText(t('tf.code.recoveryHintPasskey'))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: t('tf.code.usePasskey') }));
    await screen.findByText(t('tf.passkey.cancelled'));
    closed = false;
    await user.click(screen.getByRole('button', { name: t('tf.code.usePasskey') }));
    await waitFor(() => expect(signedIn).toHaveBeenCalledTimes(1));
    const asked = browser.get.mock.calls.at(-1) as unknown as [CredentialRequestOptions];
    expect(new Uint8Array(asked[0].publicKey!.challenge as ArrayBuffer)).toEqual(new Uint8Array([0, 1, 2]));
    expect(asked[0].publicKey!.rpId).toBe('localhost');
    expect(server.to('POST /api/auth/passkey/verify').at(-1)!.body).toEqual({ ticket: 'ticket-0123456789abcdefghij', credential: usedJson });
  });

  it('are set up instead of the app where the organization requires two steps', async () => {
    const browser = withPasskeys();
    const server = fakeServer({
      'GET /api/auth/options': () => ({ mail: false, locale: 'en-US', sso: null }),
      'POST /api/auth/login': () => ({ two_factor: 'enroll', ticket: 'ticket-0123456789abcdefghij', methods: [] }),
      'POST /api/auth/two-factor/setup': () => setup,
      'POST /api/auth/passkey/setup': () => creationOptions,
      'POST /api/auth/passkey/setup/confirm': () => ({ recovery_codes: codes }),
    });
    const signedIn = vi.fn(async () => undefined);
    render(<Login onSignedIn={signedIn} />);
    const user = userEvent.setup({ delay: null });
    await user.type(await screen.findByLabelText(t('login.email')), 'luis@demo.com');
    await user.type(screen.getByLabelText(t('login.password')), 'a password');
    await user.click(screen.getByRole('button', { name: t('login.submit') }));
    await user.click(await screen.findByRole('button', { name: t('tf.enroll.passkeyButton') }));
    await screen.findByText(t('tf.recovery.intro'));
    const asked = browser.create.mock.calls.at(-1) as unknown as [CredentialCreationOptions];
    expect(asked[0].publicKey!.rp).toEqual({ id: 'localhost', name: 'Statzy' });
    expect(new Uint8Array(asked[0].publicKey!.user.id as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3]));
    expect(server.to('POST /api/auth/passkey/setup/confirm').at(-1)!.body).toEqual({ ticket: 'ticket-0123456789abcdefghij', credential: createdJson });
    await user.click(screen.getByRole('button', { name: t('tf.recovery.done') }));
    await waitFor(() => expect(signedIn).toHaveBeenCalledTimes(1));
  });

  it('are added in Security: the first brings recovery codes, the next asks for a passkey or a code first, each is removed with one', async () => {
    withPasskeys();
    const laptop = { id: 'k1', name: 'Work laptop', created_at: '2026-12-01T10:00:00Z', last_used_at: null };
    const phone = { id: 'k2', name: 'Phone', created_at: '2026-12-02T10:00:00Z', last_used_at: '2026-12-03T10:00:00Z' };
    let status: TwoFactorStatus = { enabled: false, app_since: null, passkeys: [], required: false, recovery_left: 0 };
    const server = fakeServer({
      'GET /api/me/two-factor': () => status,
      'POST /api/me/passkeys/options': () => creationOptions,
      'POST /api/me/passkeys/confirm': () => requestOptions,
      'POST /api/me/passkeys': (req) => {
        const first = status.passkeys.length === 0;
        const added = first ? laptop : { ...phone, name: (req.body as { name: string }).name };
        status = { ...status, enabled: true, passkeys: [...status.passkeys, added], recovery_left: 10 };
        return { passkey: added, recovery_codes: first ? codes : [] };
      },
      'POST /api/me/passkeys/k1/remove': () => {
        status = { ...status, passkeys: status.passkeys.filter((k) => k.id !== 'k1') };
        return { ok: true };
      },
    });
    render(<SecurityPage />);
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('button', { name: t('tf.passkeys.add') }));
    await user.type(screen.getByLabelText(t('tf.passkeys.name')), 'Work laptop');
    await user.click(screen.getByRole('button', { name: t('tf.passkeys.create') }));
    await user.click(await screen.findByRole('button', { name: t('tf.recovery.done') }));
    await screen.findByText(t('tf.page.turnedOn'));
    expect(server.to('POST /api/me/passkeys/options')[0]!.body).toEqual({});
    expect(server.to('POST /api/me/passkeys')[0]!.body).toEqual({ credential: createdJson, name: 'Work laptop' });
    expect(screen.getByText('Work laptop')).toBeTruthy();
    expect(screen.getByText(new RegExp(t('tf.passkeys.neverUsed')))).toBeTruthy();

    // The next one: a passkey shows it is her first.
    await user.click(screen.getByRole('button', { name: t('tf.passkeys.add') }));
    await user.type(screen.getByLabelText(t('tf.passkeys.name')), 'Phone');
    expect(screen.getByText(t('tf.confirm.lead'))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: t('tf.confirm.passkey') }));
    await screen.findByText(t('tf.passkeys.addedNotice'));
    expect(server.to('POST /api/me/passkeys/options')[1]!.body).toEqual({ passkey: usedJson });
    expect(screen.getByText('Phone')).toBeTruthy();

    // Removing one, with a recovery code.
    await user.click(screen.getByRole('button', { name: t('tf.passkeys.removeLabel', { name: 'Work laptop' }) }));
    await user.type(screen.getByLabelText(t('tf.codeRecovery')), 'abcd-ef22');
    await user.click(screen.getByRole('button', { name: t('tf.passkeys.remove') }));
    await screen.findByText(t('tf.passkeys.removedNotice'));
    expect(server.to('POST /api/me/passkeys/k1/remove')[0]!.body).toEqual({ code: 'abcd-ef22' });
    expect(screen.queryByText('Work laptop')).toBeNull();
  });

  it('keep the last way where the organization requires two steps, and the app is set up after a proof', async () => {
    withPasskeys();
    const only = { id: 'k1', name: 'Security key', created_at: '2026-12-01T10:00:00Z', last_used_at: null };
    let status: TwoFactorStatus = { enabled: true, app_since: null, passkeys: [only], required: true, recovery_left: 10 };
    const server = fakeServer({
      'GET /api/me/two-factor': () => status,
      'POST /api/me/two-factor/setup': (req) => ((req.body as { code?: string }).code === 'abcd-ef22' ? setup : new Fail(400, 'That code does not match.', 'two_factor.wrong_code')),
      'POST /api/me/two-factor/confirm': () => {
        status = { ...status, app_since: new Date().toISOString() };
        return { recovery_codes: [] };
      },
    });
    render(<SecurityPage />);
    const user = userEvent.setup({ delay: null });
    await screen.findByText('Security key');
    expect(screen.queryByRole('button', { name: t('tf.passkeys.removeLabel', { name: 'Security key' }) })).toBeNull();
    await user.click(screen.getByRole('button', { name: t('tf.app.setup') }));
    await user.type(screen.getByLabelText(t('tf.codeRecovery')), 'nope');
    await user.click(screen.getByRole('button', { name: t('tf.app.setup') }));
    await screen.findByText('That code does not match.');
    await user.clear(screen.getByLabelText(t('tf.codeRecovery')));
    await user.type(screen.getByLabelText(t('tf.codeRecovery')), 'abcd-ef22');
    await user.click(screen.getByRole('button', { name: t('tf.app.setup') }));
    await user.type(await screen.findByLabelText(t('tf.codeApp')), '654321');
    await user.click(screen.getByRole('button', { name: t('tf.enroll.confirm') }));
    // No new recovery codes: the ones she has stay; nothing else to show.
    await screen.findByText(t('tf.app.added'));
    expect(server.to('POST /api/me/two-factor/setup')).toHaveLength(2);
    // With two ways now, either may go.
    expect(screen.getByRole('button', { name: t('tf.passkeys.removeLabel', { name: 'Security key' }) })).toBeTruthy();
    expect(screen.getByRole('button', { name: t('tf.app.remove') })).toBeTruthy();
  });
});
