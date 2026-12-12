/** The person signed in: their account, security, sessions and getting started. */

import { type AppSignIn, type InvitationView } from './admin';
import { enc, request } from './client';
import type { CreationOptionsJson, RequestOptionsJson } from '../webauthn';
import type { OpenSession } from '../../../src/shared/api/access';
import type { DataFormat, GettingStartedStatus, Me, PluginConnectionKind } from '../../../src/shared/api/session';
export type { GettingStartedStatus, Me } from '../../../src/shared/api/session';
export type { SessionLimits, OpenSession } from '../../../src/shared/api/access';

export const gettingStarted = {
  /** First run: the organization and its first team, with the installation admin as their admin and lead. */
  setup: (organization: string, team: string) => request<{ organization: string; team: string }>('POST', '/api/setup', { organization, team }),
  status: () => request<GettingStartedStatus>('GET', '/api/getting-started'),
};

/** What plugins add to this installation, as /api/me says: kept here for the pages that offer it. */
let extras: { formats: DataFormat[]; kinds: PluginConnectionKind[] } = { formats: [], kinds: [] };

export function setInstallationExtras(me: Pick<Me, 'data_formats' | 'connection_kinds'>): void {
  extras = { formats: me.data_formats ?? [], kinds: me.connection_kinds ?? [] };
}

/** Download formats and kinds of database plugins add here. */
export function installationExtras(): { formats: DataFormat[]; kinds: PluginConnectionKind[] } {
  return extras;
}

/** A team application that uses each person's account, and whether this person connected theirs. */
export interface MyAppAccount {
  name: string;
  description: string;
  sign_in: Exclude<AppSignIn, 'team'>;
  connected_at: string | null;
}

export const account = {
  /** sso: a button with the provider's name, 'discover' (an email first, to find the provider), or null. */
  /**
   * Public: whether the installation sends email, its single sign-on, its locale, and the interface language it
   * sets for people who have not chosen one (null: LOCALE is not set, their browser's language decides).
   */
  options: () => request<{ mail: boolean; locale: string; language?: string | null; sso?: { label: string } | 'discover' | null }>('GET', '/api/auth/options'),
  /** Starts a single sign-on: where to go to sign in with the provider. */
  /** `back`: the page to come back to after signing in (a path of this site; the server checks it). */
  ssoStart: (email?: string, back?: string) => request<{ url: string }>('POST', '/api/auth/sso/start', { ...(email ? { email } : {}), ...(back ? { back } : {}) }),
  forgot: (email: string) => request<{ ok: true; mail: boolean }>('POST', '/api/auth/forgot', { email }),
  reset: (token: string) => request<{ email: string }>('GET', `/api/auth/reset/${enc(token)}`),
  setPassword: (token: string, password: string) => request<{ ok: true; email: string }>('POST', '/api/auth/reset', { token, password }),
  invitation: (token: string) => request<InvitationView>('GET', `/api/invitations/${enc(token)}`),
  /** sso: the account was made without a password; the person signs in at the organization's provider next. */
  accept: (token: string, account?: { name: string; password?: string }) =>
    request<{ ok: true; sso?: true } | SecondStep>('POST', `/api/invitations/${enc(token)}/accept`, account ?? {}),
  /** The second step of a sign-in: a code from the app, or a recovery code. */
  twoFactor: (ticket: string, code: string) => request<{ ok: true }>('POST', '/api/auth/two-factor', { ticket, code }),
  /** Setting it up to sign in, where the organization requires it: the secret to scan. */
  twoFactorSetup: (ticket: string) => request<TwoFactorSetup>('POST', '/api/auth/two-factor/setup', { ticket }),
  twoFactorConfirm: (ticket: string, code: string) => request<{ recovery_codes: string[] }>('POST', '/api/auth/two-factor/setup/confirm', { ticket, code }),
  /** The second step with a passkey: what the browser needs, then what it signed. */
  passkeyOptions: (ticket: string) => request<RequestOptionsJson>('POST', '/api/auth/passkey/options', { ticket }),
  passkeyVerify: (ticket: string, credential: unknown) => request<{ ok: true }>('POST', '/api/auth/passkey/verify', { ticket, credential }),
  /** Setting two-step sign-in up with a passkey where it is required. */
  passkeySetup: (ticket: string) => request<CreationOptionsJson>('POST', '/api/auth/passkey/setup', { ticket }),
  passkeySetupConfirm: (ticket: string, credential: unknown, name?: string) =>
    request<{ recovery_codes: string[] }>('POST', '/api/auth/passkey/setup/confirm', { ticket, credential, ...(name ? { name } : {}) }),
};

/** The ways of taking the second step besides a recovery code. */
export type SecondStepMethod = 'app' | 'passkey';

/** A right password with something still to come: a code or a passkey, or setting up two-step sign-in first. */
export interface SecondStep {
  two_factor: 'code' | 'enroll';
  ticket: string;
  methods: SecondStepMethod[];
}

/** What setting up two-step sign-in shows: the secret, as text and as a QR code (SVG) to scan. */
export interface TwoFactorSetup {
  secret: string;
  uri: string;
  qr_svg: string;
}

/** What shows it is the person: a code (from the app, or a recovery code), or a passkey the browser used. */
export interface Proof {
  code?: string;
  passkey?: unknown;
}

export interface Passkey {
  id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

export interface TwoFactorStatus {
  /** On: the person has the authenticator app or a passkey. */
  enabled: boolean;
  /** Since when the app is set up; null when it is not. */
  app_since: string | null;
  passkeys: Passkey[];
  /** An organization of the person's requires it: it cannot be turned off. */
  required: boolean;
  /** Recovery codes not used yet. */
  recovery_left: number;
}

/** The person's own two-step sign-in. */
export const security = {
  status: () => request<TwoFactorStatus>('GET', '/api/me/two-factor'),
  /** Sets the app up; with a passkey already, with what shows it is the person. */
  setup: (proof: Proof = {}) => request<TwoFactorSetup>('POST', '/api/me/two-factor/setup', proof),
  confirm: (code: string) => request<{ recovery_codes: string[] }>('POST', '/api/me/two-factor/confirm', { code }),
  recovery: (proof: Proof) => request<{ recovery_codes: string[] }>('POST', '/api/me/two-factor/recovery', proof),
  /** Removes the authenticator app. */
  off: (proof: Proof) => request<{ ok: true }>('POST', '/api/me/two-factor/off', proof),
  /** What the browser needs to confirm it is the person with one of their passkeys. */
  passkeyConfirm: () => request<RequestOptionsJson>('POST', '/api/me/passkeys/confirm', {}),
  /** What the browser needs to create a passkey; with two-step sign-in on, with a proof. */
  passkeyOptions: (proof: Proof = {}) => request<CreationOptionsJson>('POST', '/api/me/passkeys/options', proof),
  /** Keeps the passkey created; recovery codes when it is the first way of two-step sign-in. */
  addPasskey: (credential: unknown, name: string) => request<{ passkey: Passkey; recovery_codes: string[] }>('POST', '/api/me/passkeys', { credential, name }),
  removePasskey: (id: string, proof: Proof) => request<{ ok: true }>('POST', `/api/me/passkeys/${enc(id)}/remove`, proof),
  /** Whether the person has a password here that they may change. */
  password: () => request<{ has_password: boolean; allowed: boolean }>('GET', '/api/me/password'),
  /** Changes it with the current one: the person's other sessions and personal tokens end. */
  changePassword: (current: string, password: string) => request<{ ok: true }>('POST', '/api/me/password', { current, password }),
  /** Where the person is signed in. */
  sessions: () => request<{ sessions: OpenSession[] }>('GET', '/api/me/sessions'),
  /** Ends one session, or every other one ('others'). */
  endSessions: (which: string) => request<{ ended: number }>('DELETE', `/api/me/sessions/${enc(which)}`),
};

