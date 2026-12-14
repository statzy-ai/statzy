import { createTeam, organizationAdminView, renameTeam } from '../../../admin.js';
import { createInvitation, isInstallationAdmin, listInvitations, removeOrganizationAdmin, renewInvitation, revokeInvitation } from '../../../access.js';
import { UserError } from '../../../errors.js';
import { deleteDesignSystem, designLogoFile, listDesignSystems, saveDesignSystem, setDesignLogo } from '../../../design-systems.js';
import { removeSso, saveSso, SSO_CALLBACK_PATH, ssoSettings } from '../../../sso.js';
import { addDomain, listDomains, removeDomain, verifyDomain } from '../../../domains.js';
import { sessionLimitsOf, setSessionLimits } from '../../../session-limits.js';
import { serviceProvider } from '../../../saml.js';
import { createScimToken, removeScimToken, scimStatus } from '../../../scim.js';
import { SCIM_PATH } from '../../scim.js';
import { body, str, type ApiApp } from '../../kit.js';
import { retentionOf, setRetention } from '../../../retention.js';
import { designFromImage } from '../../../design-from-image.js';
import { flag, type AdminContext } from './context.js';
import type { AuditSinkSet, AuditSinkStatus, OrganizationAdmin, OrgDomain, ScimToken, SsoSettings, TeamCreated } from '../../../shared/api/admin.js';
import type { InvitationSent, Retention, SessionLimits } from '../../../shared/api/access.js';
import type { DesignSuggestion, DesignSystem } from '../../../shared/api/design.js';
import { auditSinkStatus, removeAuditSink, setAuditSink } from '../../../audit-sink.js';
import {
  organizationSettings,
  resetMemberTwoFactor,
  setAllowedNetworks,
  setChannelsAllowed,
  setDeliveryDomains,
  setRequireTwoFactor,
  setShareLinks,
  setUsageNames,
} from '../../../organization-settings.js';

/**
 * Administration of an organization: its teams, administrators, invitations, domains, sign-in rules (single
 * sign-on, two-step, sessions, networks), design systems, channels, retention and the activity log's receiver;
 * and taking two-step sign-in off a team member, which only an organization admin may do. The assistant's
 * providers and models are in assistant.ts, the activity log itself in team.ts.
 */
export function organizationAdminRoutes(app: ApiApp, k: AdminContext) {
  const { services, options, db, pool, addressOf, guarded, managedTeam, managedOrganization, inviting, deliver, audited, unaudited } = k;

  app.get(
    '/api/admin/orgs/:org',
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      // Read at once: none depends on another.
      const [settings, view, invitations, retention, sessions, designSystems, domains, canVerifyByHand, sso, scim] = await Promise.all([
        organizationSettings(db, org.id),
        organizationAdminView(db, org.id),
        listInvitations(db, { organizationId: org.id }),
        retentionOf(db, org.id),
        sessionLimitsOf(db, org.id),
        listDesignSystems(db, org.id),
        listDomains(db, org.id),
        isInstallationAdmin(db, s.userId),
        ssoSettings(db, org.id, options.publicUrl),
        scimStatus(db, org.id),
      ]);
      return c.json({
        id: org.slug,
        name: org.name,
        ...view,
        invitations,
        mail: Boolean(options.mailer),
        share_links: settings.share_links,
        // Whether its teams may post outside the platform (Slack, Teams, a webhook).
        channels: settings.channels_allowed,
        // Whether its teams' leads see who read each dashboard, or counts only.
        usage_names: settings.usage_names,
        // How long it keeps assistant conversations, the query log and the activity log.
        retention,
        // Members who sign in with a password also need a passkey or a code from an app.
        require_two_factor: settings.require_two_factor,
        // The networks its people may sign in from (empty: anywhere), and the address the server sees this request
        // come from: with a wrong TRUST_PROXY every visitor looks like the proxy.
        allowed_networks: settings.allowed_networks,
        your_address: addressOf(c) ?? null,
        // How long a session may go unused, and how long a personal token may last.
        sessions,
        active_share_links: settings.active_share_links,
        delivery_domains: settings.delivery_domains,
        design_systems: designSystems,
        // Themes plugins offer: an admin adds one as a design system of the organization, a copy it can then change.
        plugin_themes: services.plugins.themes().map((t) => ({
          plugin: t.plugin,
          plugin_title: t.pluginTitle,
          id: t.id,
          name: t.name,
          description: t.description ?? '',
          tokens: t.tokens,
          texts: t.texts,
          plugin_texts: t.pluginTexts,
        })),
        // Email domains it showed are its own (or is showing), and whether this person may accept one without DNS.
        domains,
        can_verify_by_hand: canVerifyByHand,
        sso,
        sso_redirect_uri: `${options.publicUrl}${SSO_CALLBACK_PATH}`,
        // What the installation is for a SAML provider, to give it before anything is saved.
        sso_service_provider: serviceProvider(options.publicUrl),
        // The directory (SCIM): where it reaches the platform, its token, and the people and groups it keeps.
        scim: { url: `${options.publicUrl.replace(/\/+$/, '')}${SCIM_PATH}`, ...scim },
        // Addresses outside the teams that deliveries go to now, in the approved domains or not.
        outside_recipients: settings.outside_recipients,
      } satisfies OrganizationAdmin);
    }),
  );

  // Email domains scheduled deliveries may go to outside the team. Removing one stops
  // its addresses getting them (they stay listed, and get them again if it comes back).
  app.put(
    '/api/admin/orgs/:org/delivery-domains',
    audited('org.delivery_domains'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      return c.json({ domains: await setDeliveryDomains(db, org.id, (await body(c))['domains']) });
    }),
  );

  // Email domains: added with the TXT record that shows they are the organization's, then verified.
  app.post(
    '/api/admin/orgs/:org/domains',
    // As the organization keeps it: lower case, without spaces or @.
    audited('domain.add', (r) => (typeof r['domain'] === 'string' ? { target: r['domain'] } : {})),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      return c.json((await addDomain(db, org.id, s.userId, (await body(c))['domain'])) satisfies OrgDomain);
    }),
  );

  // By its TXT record; or, for an installation admin, by hand (a domain with no public DNS).
  app.post(
    '/api/admin/orgs/:org/domains/:domain/verify',
    audited('domain.verify'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      const byHand = (await body(c))['by_hand'] === true;
      if (byHand && !(await isInstallationAdmin(db, s.userId))) {
        throw new UserError('Only an installation admin accepts a domain without its TXT record.', 'forbidden', 'domain.by_hand');
      }
      return c.json((await verifyDomain(db, org.id, s.userId, c.req.param('domain') ?? '', byHand)) satisfies OrgDomain);
    }),
  );

  app.delete(
    '/api/admin/orgs/:org/domains/:domain',
    audited('domain.remove'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      await removeDomain(db, org.id, c.req.param('domain') ?? '');
      return c.json({ ok: true });
    }),
  );

  // Single sign-on: the organization's identity provider for its email domains. Saving checks that the provider answers.
  app.put(
    '/api/admin/orgs/:org/sso',
    audited('org.sso'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      return c.json((await saveSso(db, pool.box, { organizationId: org.id, userId: s.userId, input: await body(c), publicUrl: options.publicUrl })) satisfies SsoSettings);
    }),
  );

  app.delete(
    '/api/admin/orgs/:org/sso',
    audited('org.sso_removed'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      await removeSso(db, org.id);
      return c.json({ ok: true });
    }),
  );

  // The directory's token (SCIM): a new one replaces the one it had, and is shown once.
  app.post(
    '/api/admin/orgs/:org/scim-token',
    audited('org.scim_token'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      return c.json((await createScimToken(db, org.id, s.userId)) satisfies ScimToken);
    }),
  );

  // Without a token the directory reaches nothing; the people it created stay as they are.
  app.delete(
    '/api/admin/orgs/:org/scim-token',
    audited('org.scim_token_removed'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      await removeScimToken(db, org.id);
      return c.json({ ok: true });
    }),
  );

  // Design systems: the organization's colors, type and styles. Its admins define them; each team picks its default.
  app.post(
    '/api/admin/orgs/:org/design-systems',
    audited('design.create'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      const b = await body(c);
      return c.json((await saveDesignSystem(db, { organizationId: org.id, userId: s.userId, name: b['name'], tokens: b['tokens'] })) satisfies DesignSystem);
    }),
  );

  // A design system from a picture of a report or page: the assistant reads its style, an admin reviews it (nothing is saved).
  app.post(
    '/api/admin/orgs/:org/design-systems/from-image',
    unaudited('only proposes a design from a picture; saving it is design.create'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      const image = new Uint8Array(await c.req.arrayBuffer());
      return c.json(
        (await designFromImage(services, { organizationId: org.id, userId: s.userId, image, language: c.req.query('language') ?? options.locale }, options.model)) satisfies DesignSuggestion,
      );
    }),
  );

  app.put(
    '/api/admin/orgs/:org/design-systems/:id',
    audited('design.update'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      const b = await body(c);
      return c.json((await saveDesignSystem(db, { organizationId: org.id, userId: s.userId, id: c.req.param('id') ?? '', name: b['name'], tokens: b['tokens'] })) satisfies DesignSystem);
    }),
  );

  // A design system's logo: the image itself is the body. Pages drawn with the system show it where pt-image says src="logo".
  app.put(
    '/api/admin/orgs/:org/design-systems/:id/logo',
    audited('design.logo'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      return c.json((await setDesignLogo(db, { organizationId: org.id, userId: s.userId, id: c.req.param('id') ?? '', bytes })) satisfies DesignSystem);
    }),
  );

  app.delete(
    '/api/admin/orgs/:org/design-systems/:id/logo',
    audited('design.logo'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      return c.json((await setDesignLogo(db, { organizationId: org.id, userId: s.userId, id: c.req.param('id') ?? '', bytes: null })) satisfies DesignSystem);
    }),
  );

  /** The logo as the image it is, for the admins' page to show. */
  app.get(
    '/api/admin/orgs/:org/design-systems/:id/logo',
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      const file = await designLogoFile(db, org.id, c.req.param('id') ?? '');
      if (!file) throw new UserError('This design system has no logo.', 'not_found', 'design.no_logo');
      return new Response(Buffer.from(file.bytes), { headers: { 'content-type': file.mime, 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff' } });
    }),
  );

  app.delete(
    '/api/admin/orgs/:org/design-systems/:id',
    audited('design.delete'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      await deleteDesignSystem(db, org.id, c.req.param('id') ?? '');
      return c.json({ ok: true });
    }),
  );

  // Share links: an organization admin turns them off for every team; the links stop working while they are off.
  app.put(
    '/api/admin/orgs/:org/share-links',
    audited('org.share_links'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      const enabled = flag((await body(c))['enabled'], 'enabled');
      await setShareLinks(db, org.id, enabled);
      return c.json({ enabled });
    }),
  );

  // Channels outside the platform: off until an organization admin lets its teams post there.
  app.put(
    '/api/admin/orgs/:org/channels',
    audited('org.channels'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      const allowed = flag((await body(c))['allowed'], 'allowed');
      await setChannelsAllowed(db, org.id, allowed);
      return c.json({ allowed });
    }),
  );

  // The activity log sent elsewhere as it grows: where, how far it got, and the key that signs each post.
  app.get(
    '/api/admin/orgs/:org/audit-sink',
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      return c.json({ sink: await auditSinkStatus(services, org.id) } satisfies { sink: AuditSinkStatus | null });
    }),
  );
  app.put(
    '/api/admin/orgs/:org/audit-sink',
    // Its host only: the address may hold a secret, and the signing key is never kept in the log.
    audited('org.audit_sink', (r) => ({ details: { host: r['host'] } })),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      return c.json((await setAuditSink(services, org.id, (await body(c))['url'], s.userId)) satisfies AuditSinkSet);
    }),
  );
  app.delete(
    '/api/admin/orgs/:org/audit-sink',
    audited('org.audit_sink_removed'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      await removeAuditSink(services, org.id);
      return c.json({ ok: true });
    }),
  );

  // Who read what: readers' names for the teams' leads, or counts only (the default).
  app.put(
    '/api/admin/orgs/:org/usage-names',
    audited('org.usage_names'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      const on = flag((await body(c))['on'], 'on');
      await setUsageNames(db, org.id, on);
      return c.json({ on });
    }),
  );

  // Two-step sign-in: an organization admin requires it of the members who sign in with a password.
  app.put(
    '/api/admin/orgs/:org/two-factor',
    audited('org.two_factor'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      const required = flag((await body(c))['required'], 'required');
      await setRequireTwoFactor(db, org.id, required, s.userId);
      return c.json({ required });
    }),
  );

  // The networks the organization's people may sign in from. Not a list that leaves out the admin saving it
  // (an installation admin, never held back, may): they would be locked out of the page that changes it.
  app.put(
    '/api/admin/orgs/:org/networks',
    audited('org.networks', (r) => ({ details: { networks: r['networks'] } })),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      const networks = await setAllowedNetworks(db, org.id, (await body(c))['networks'], { userId: s.userId, address: addressOf(c) });
      return c.json({ networks });
    }),
  );

  // How long a session of the organization's people may go unused, and how long their personal tokens may last.
  app.put(
    '/api/admin/orgs/:org/sessions',
    // Limits are no secret, though one is named after tokens: the log has what was set, and how many tokens it shortened.
    audited('org.sessions', (r, b) => ({
      details: {
        ...('idle_hours' in b ? { idle_hours: r['idle_hours'] } : {}),
        ...('token_max_days' in b ? { token_max_days: r['token_max_days'] } : {}),
        ...(r['tokens_shortened'] ? { tokens_shortened: r['tokens_shortened'] } : {}),
      },
    })),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      return c.json((await setSessionLimits(db, org.id, await body(c))) satisfies SessionLimits & { tokens_shortened: number });
    }),
  );

  // How long the organization keeps what its people asked and did.
  app.put(
    '/api/admin/orgs/:org/retention',
    audited('org.retention'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      return c.json((await setRetention(db, org.id, await body(c))) satisfies Retention);
    }),
  );

  // Someone who lost their phone and their recovery codes: an organization admin takes two-step sign-in off them.
  app.delete(
    '/api/admin/teams/:org/:team/members/:email/two-factor',
    audited('member.two_factor_reset'),
    guarded(async (c, s) => {
      const team = await managedTeam(c, s.userId);
      await resetMemberTwoFactor(db, s.userId, team, c.req.param('email') ?? '');
      return c.json({ ok: true });
    }),
  );

  app.post(
    '/api/admin/orgs/:org/teams',
    audited('team.create'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      const b = await body(c);
      const team = await createTeam(db, { organization: org.slug, name: str(b, 'name') ?? '', ...(str(b, 'id') ? { slug: str(b, 'id')! } : {}) });
      return c.json({ id: team.slug, name: team.name, ref: team.ref } satisfies TeamCreated);
    }),
  );

  app.patch(
    '/api/admin/orgs/:org/teams/:team',
    audited('team.rename'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      const b = await body(c);
      const team = await renameTeam(db, {
        team: `${org.slug}/${c.req.param('team')}`,
        ...(str(b, 'id') !== undefined ? { slug: str(b, 'id')! } : {}),
        ...(str(b, 'name') !== undefined ? { name: str(b, 'name')! } : {}),
      });
      return c.json({ id: team.slug, name: team.name, ref: team.ref } satisfies TeamCreated);
    }),
  );

  app.delete(
    '/api/admin/orgs/:org/admins/:email',
    audited('org_admin.remove'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      await removeOrganizationAdmin(db, { organization: org.slug, email: c.req.param('email') ?? '' });
      return c.json({ ok: true });
    }),
  );

  app.post(
    '/api/admin/orgs/:org/invitations',
    audited('invitation.create'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      const email = str(await body(c), 'email') ?? '';
      const inv = await inviting(s.userId, () => createInvitation(db, { email, invitedBy: s.userId, target: { kind: 'organization', organizationId: org.id } }));
      return c.json((await deliver(inv, s.name, { kind: 'organization', organization: org.name })) satisfies InvitationSent);
    }),
  );

  app.post(
    '/api/admin/orgs/:org/invitations/:id/renew',
    audited('invitation.renew'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      const inv = await inviting(s.userId, () => renewInvitation(db, c.req.param('id') ?? '', { organizationId: org.id }, s.userId));
      return c.json((await deliver(inv, s.name, { kind: 'organization', organization: org.name })) satisfies InvitationSent);
    }),
  );

  app.delete(
    '/api/admin/orgs/:org/invitations/:id',
    audited('invitation.revoke'),
    guarded(async (c, s) => {
      const org = await managedOrganization(c, s.userId);
      await revokeInvitation(db, c.req.param('id') ?? '', { organizationId: org.id });
      return c.json({ ok: true });
    }),
  );
}
