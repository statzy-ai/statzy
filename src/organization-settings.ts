import { canManageOrganization, isInstallationAdmin } from './access.js';
import { beyondOrganization } from './admin.js';
import type { Db } from './db.js';
import { UserError } from './errors.js';
import { inNetworks, parseNetworks } from './networks.js';
import { parseDomains } from './schedules/outside.js';
import { clearTwoFactor } from './two-factor.js';

/**
 * An organization's own settings, as its admins set them: where scheduled
 * deliveries may go, whether its teams may share links or post outside the
 * platform, whether leads see readers' names, whether two-step sign-in is
 * required, and the networks its people may sign in from. Whoever changes
 * one (the administration, a future API) goes through these functions.
 */

export interface OrganizationSettings {
  share_links: boolean;
  /** Whether its teams may post outside the platform (Slack, Teams, a webhook). */
  channels_allowed: boolean;
  /** Whether its teams' leads see who read each dashboard, or counts only. */
  usage_names: boolean;
  /** Members who sign in with a password also need a passkey or a code from an app. */
  require_two_factor: boolean;
  /** Email domains scheduled deliveries may go to outside the teams. */
  delivery_domains: string[];
  /** The networks its people may sign in from; empty: anywhere. */
  allowed_networks: string[];
  /** Share links of its teams that work now. */
  active_share_links: number;
  /** Addresses outside the teams that deliveries go to now, in the approved domains or not. */
  outside_recipients: number;
}

export async function organizationSettings(db: Db, organizationId: string): Promise<OrganizationSettings> {
  const [row] = await db.query<OrganizationSettings>(
    `SELECT o.share_links, o.channels_allowed, o.usage_names, o.require_two_factor, o.delivery_domains, o.allowed_networks,
            (SELECT count(*)::int FROM share_links l JOIN teams t ON t.id = l.team_id
              WHERE t.organization_id = o.id AND l.revoked_at IS NULL AND (l.expires_at IS NULL OR l.expires_at > now())) AS active_share_links,
            (SELECT count(DISTINCT g.email)::int FROM dashboard_schedule_guests g
               JOIN dashboard_schedules s ON s.id = g.schedule_id
               JOIN dashboards d ON d.id = s.dashboard_id
               JOIN teams t ON t.id = d.team_id
              WHERE t.organization_id = o.id) AS outside_recipients
       FROM organizations o WHERE o.id = $1`,
    [organizationId],
  );
  return (
    row ?? {
      share_links: false,
      channels_allowed: false,
      usage_names: false,
      require_two_factor: false,
      delivery_domains: [],
      allowed_networks: [],
      active_share_links: 0,
      outside_recipients: 0,
    }
  );
}

/** Email domains scheduled deliveries may go to outside the team. Removing one stops its addresses getting them (they stay listed). */
export async function setDeliveryDomains(db: Db, organizationId: string, value: unknown): Promise<string[]> {
  const domains = parseDomains(value);
  await db.query('UPDATE organizations SET delivery_domains = $2 WHERE id = $1', [organizationId, domains]);
  return domains;
}

/** Share links for every team of the organization; the links stop working while they are off. */
export async function setShareLinks(db: Db, organizationId: string, enabled: boolean): Promise<void> {
  await db.query('UPDATE organizations SET share_links = $2 WHERE id = $1', [organizationId, enabled]);
}

/** Channels outside the platform: off until an organization admin lets its teams post there. */
export async function setChannelsAllowed(db: Db, organizationId: string, allowed: boolean): Promise<void> {
  await db.query('UPDATE organizations SET channels_allowed = $2 WHERE id = $1', [organizationId, allowed]);
}

/** Readers' names for the teams' leads, or counts only (the default). */
export async function setUsageNames(db: Db, organizationId: string, on: boolean): Promise<void> {
  await db.query('UPDATE organizations SET usage_names = $2 WHERE id = $1', [organizationId, on]);
}

/**
 * Two-step sign-in, required of the members who sign in with a password.
 * Sessions opened with a password alone end when it starts to be required:
 * the next sign-in asks for a code, or sets it up. Not the admin's own, who
 * is setting it now and sets theirs up at their next sign-in.
 */
export async function setRequireTwoFactor(db: Db, organizationId: string, required: boolean, actorId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [before] = await tx.query<{ required: boolean }>('SELECT require_two_factor AS required FROM organizations WHERE id = $1 FOR UPDATE', [organizationId]);
    await tx.query('UPDATE organizations SET require_two_factor = $2 WHERE id = $1', [organizationId, required]);
    if (!required || before?.required) return;
    await tx.query(
      `DELETE FROM sessions WHERE user_id IN (
         SELECT u.id FROM users u
          WHERE u.totp_enabled_at IS NULL AND NOT EXISTS (SELECT 1 FROM user_passkeys p WHERE p.user_id = u.id)
            AND u.password_hash IS NOT NULL AND u.id <> $2
            AND (EXISTS (SELECT 1 FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.user_id = u.id AND t.organization_id = $1)
                 OR EXISTS (SELECT 1 FROM organization_admins a WHERE a.user_id = u.id AND a.organization_id = $1)))`,
      [organizationId, actorId],
    );
  });
}

/**
 * The networks the organization's people may sign in from. Not a list that
 * leaves out the admin saving it (an installation admin, never held back,
 * may): they would be locked out of the page that changes it.
 */
export async function setAllowedNetworks(db: Db, organizationId: string, value: unknown, by: { userId: string; address: string | undefined }): Promise<string[]> {
  const networks = parseNetworks(value);
  if (networks.length && !inNetworks(by.address, networks) && !(await isInstallationAdmin(db, by.userId))) {
    throw new UserError(`Your address (${by.address ?? 'unknown'}) is not in the list: add it, or you would be locked out yourself.`, 'invalid', 'org.networks_without_you', {
      p1: by.address ?? '?',
    });
  }
  await db.query('UPDATE organizations SET allowed_networks = $2 WHERE id = $1', [organizationId, networks]);
  return networks;
}

/**
 * Someone who lost their phone and their recovery codes: an organization
 * admin takes two-step sign-in off a member of one of its teams. It guards
 * every organization the person works in, so only an installation admin
 * takes it off someone who is not this organization's alone.
 */
export async function resetMemberTwoFactor(db: Db, actorId: string, team: { id: string; organizationId: string }, email: string): Promise<void> {
  if (!(await canManageOrganization(db, actorId, team.organizationId))) {
    throw new UserError('Only an admin of the organization takes two-step sign-in off someone.', 'forbidden', 'two_factor.admin_only');
  }
  const address = email.trim().toLowerCase();
  const [member] = await db.query<{ id: string }>('SELECT u.id FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.team_id = $1 AND lower(u.email) = $2', [
    team.id,
    address,
  ]);
  if (!member) throw new UserError(`${address} is not a member of this team.`, 'not_found', 'member.not_in_team', { p1: address });
  if (!(await isInstallationAdmin(db, actorId)) && (await beyondOrganization(db, member.id, team.organizationId))) {
    throw new UserError(
      `${address} also belongs to another organization, or administers the installation: only an installation admin takes two-step sign-in off them.`,
      'forbidden',
      'two_factor.not_theirs',
      { p1: address },
    );
  }
  await clearTwoFactor(db, member.id);
}
