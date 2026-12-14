/**
 * The HTTP API's contract, written once (API-2): what the server sends and the
 * web app reads, as types (and the lists some are made of). The server's
 * modules re-export them under the names they always had; web/src/api does
 * the same, so a field renamed on one side fails the type check of the other.
 * Where the server keeps a richer type of its own (a Zod schema, a database
 * row), test/wire-contract.test.ts checks it still fits the one here.
 *
 * This module: who may do what, and how people sign in.
 */

/** A member's role in a team. */
export type Role = 'lead' | 'editor' | 'viewer';

/** Who a published dashboard is for: its owner, its area's members (and the team's leads), or the whole team. */
export type Visibility = 'private' | 'area' | 'team';

export const TEAM_SHARE_MODES = ['data', 'template'] as const;
/** How a dashboard is shared with another team: with its data (read-only, as whoever shared it) or as a template. */
export type TeamShareMode = (typeof TEAM_SHARE_MODES)[number];

/** An organization's identity provider: OpenID Connect or SAML. */
export type SsoProtocol = 'oidc' | 'saml';

/** A rule of single sign-on: people in this group of the provider ("*": everyone who signs in) are in this team with this role. */
export interface SsoRule {
  group: string;
  team: string;
  role: Role;
}

/** The installation as a SAML service provider: what an organization admin gives their provider. */
export interface ServiceProvider {
  entity_id: string;
  acs_url: string;
  metadata_url: string;
}

/** How long an organization's people stay signed in: hours a session may go unused, and days a personal token may last (null: no limit). */
export interface SessionLimits {
  idle_hours: number;
  token_max_days: number | null;
}

/** A person's open session, as they see it: its browser and system ("Chrome · Windows", or empty), address, start and last use. */
export interface OpenSession {
  id: string;
  current: boolean;
  device: string;
  address: string | null;
  created_at: string;
  last_seen_at: string;
}

/** How long an organization keeps what its people asked and did, in days; null: as long as it exists. */
export interface Retention {
  conversations: number | null;
  query_log: number;
  activity: number | null;
}

/** What inviting someone returns: the link only when no email was sent. */
export interface InvitationSent {
  email: string;
  sent: boolean;
  url?: string;
  expires_at: string;
}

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

export interface InvitationView {
  email: string;
  kind: 'team' | 'organization';
  role: Role | null;
  team: string | null;
  organization: string;
  invited_by: string | null;
  expires_at: string;
  status: 'open' | 'expired' | 'used';
  account_exists: boolean;
  /** Its organization signs in this email's domain with single sign-on only: a new account gets no password. */
  sso_required: boolean;
  signed_in_as: string | null;
}

/**
 * Public (GET /api/auth/options): whether the installation sends email, its single sign-on (a button with the
 * provider's name, 'discover' for an email first to find the provider, or none), its locale, and the interface
 * language it sets for people who have not chosen one (null: LOCALE is not set, their browser's language decides).
 */
export interface AuthOptions {
  mail: boolean;
  locale: string;
  language?: string | null;
  sso?: { label: string } | 'discover' | null;
}

/** New recovery codes, shown once. */
export interface RecoveryCodes {
  recovery_codes: string[];
}

/** A passkey just kept, with recovery codes when it is the first way of two-step sign-in. */
export interface PasskeyAdded extends RecoveryCodes {
  passkey: Passkey;
}

/** A personal token as its owner sees it: the token itself is shown once, when it is made. */
export interface PersonalToken {
  prefix: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
  /** For the assistant (mcp), or for scripts and spreadsheets (api). */
  scope: 'mcp' | 'api';
  /** An assistant's token offered only the tools that read. */
  read_only: boolean;
}

/** The person's tokens in the active team, and the most days a new one may last when the organization limits it. */
export interface PersonalTokens {
  max_days: number | null;
  tokens: PersonalToken[];
}

/** A token just made: the token, this once, and the addresses it is used at. */
export interface CreatedToken {
  token: string;
  prefix: string;
  expires_at: string | null;
  scope: 'mcp' | 'api';
  read_only: boolean;
  mcp_url: string;
  api_url: string;
}
