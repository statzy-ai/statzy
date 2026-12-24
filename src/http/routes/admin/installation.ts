import { findOrganization } from '../../../access.js';
import { createOrganization, listOrganizations, listPeople } from '../../../admin.js';
import { serverCodeRuns } from '../../../connectors/kinds.js';
import { pluginTexts } from '../../../plugins.js';
import { galleryKeys } from '../../../gallery-signature.js';
import { addsOf, compareVersions, installedOnDisk, installedRecords, installPlugin, readGallery, removePlugin, type Gallery } from '../../../plugin-gallery.js';
import { createPasswordReset } from '../../../access.js';
import { UserError } from '../../../errors.js';
import { auditEverywhere, organizationsOfPerson } from '../../../audit.js';
import { body, str, type ApiApp } from '../../kit.js';
import type { AdminContext } from './context.js';
import type { InstallationAdmin, PeoplePage, PluginInstalled, PluginsAdmin, ResetLink } from '../../../shared/api/admin.js';

/** Administration of the installation: its administrators, organizations, mail, plugins from the gallery and settings that apply to everyone. */
export function installationAdminRoutes(app: ApiApp, k: AdminContext) {
  const { services, options, db, guarded, needInstallationAdmin, audited, unaudited } = k;

  /** An entry in every organization's activity: what the installation admin did affects them all. */
  const everywhere = (actorId: string, action: string, target: string, details: Record<string, unknown>) => auditEverywhere(db, { actorId, action, target, details });

  const pluginSetup = () => {
    if (!services.pluginSetup) throw new UserError('Plugins are not managed from here in this installation.', 'invalid', 'gallery.unmanaged');
    return services.pluginSetup;
  };

  /**
   * The plugins of the installation and of its gallery. What was installed or
   * removed since the server started is told apart: it loads at the next start.
   */
  app.get(
    '/api/admin/plugins',
    guarded(async (c, s) => {
      await needInstallationAdmin(s.userId);
      const setup = pluginSetup();
      const loaded = services.plugins.list();
      const records = installedRecords(setup.installedDir);
      const onDisk = installedOnDisk(setup.installedDir);
      let gallery: Gallery | null = null;
      let galleryError: string | null = null;
      if (setup.gallery) {
        try {
          gallery = await readGallery(setup.gallery, { forList: true, keys: galleryKeys(setup.gallery, setup.galleryKey) });
        } catch (err) {
          galleryError = err instanceof UserError ? err.message : 'The gallery could not be read.';
        }
      }
      const statusOf = (name: string, version: string) => {
        const p = loaded.find((x) => x.name === name);
        if (p && p.source !== 'installed') return 'shipped';
        const have = records.find((r) => r.name === name)?.version ?? (onDisk.includes(name) ? p?.version : undefined);
        if (have === undefined) return 'available';
        // Only a newer version is an update; one the server cannot order is, when it differs.
        return have === version || (compareVersions(version, have) ?? 1) <= 0 ? 'installed' : 'update';
      };
      return c.json({
        installed: loaded.map((p) => ({
          name: p.name,
          version: p.version,
          title: p.title,
          description: p.description,
          texts: pluginTexts(p),
          source: p.source ?? 'shipped',
          adds: addsOf(p),
          server: Boolean(p.server),
          server_runs: Boolean(p.server) && serverCodeRuns(p.name),
          // Installed from a gallery and gone from the folder: it goes at the next start.
          removed: p.source === 'installed' && !onDisk.includes(p.name),
          // On disk in another version than the one running: the other loads at the next start.
          next_version: p.source === 'installed' ? (records.find((r) => r.name === p.name && r.version !== p.version)?.version ?? null) : null,
        })),
        // Installed since the server started: they load at the next start.
        // Or there when it started, and skipped: why, from the server's reading of it.
        pending: onDisk
          .filter((n) => !loaded.some((p) => p.name === n))
          .map((n) => ({ name: n, version: records.find((r) => r.name === n)?.version ?? '', skipped: services.plugins.skipped(n) ?? null })),
        gallery: setup.gallery
          ? {
              url: gallery?.url ?? setup.gallery,
              signed: gallery?.signed ?? null,
              error: galleryError,
              problems: gallery?.problems ?? [],
              plugins: (gallery?.plugins ?? []).map((p) => ({ ...p, status: statusOf(p.name, p.version) })),
            }
          : null,
        server_plugins: setup.serverPlugins,
      } satisfies PluginsAdmin);
    }),
  );

  app.post(
    '/api/admin/plugins/install',
    unaudited('recorded in every organization by the handler: a plugin of the installation affects them all'),
    guarded(async (c, s) => {
      await needInstallationAdmin(s.userId);
      const setup = pluginSetup();
      if (!setup.gallery) throw new UserError('This installation has no gallery (PLUGIN_GALLERY).', 'invalid', 'gallery.off');
      const b = await body(c);
      const name = str(b, 'name') ?? '';
      const done = await installPlugin({
        gallery: await readGallery(setup.gallery, { keys: galleryKeys(setup.gallery, setup.galleryKey) }),
        name,
        shippedDir: setup.shippedDir,
        installedDir: setup.installedDir,
        upgrade: b['upgrade'] === true,
      });
      await everywhere(s.userId, 'plugin.install', done.name, { version: done.version, ...(done.replaced ? { replaced: done.replaced } : {}), server: done.server });
      return c.json({ ...done, server_runs: done.server && setup.serverPlugins.includes(done.name) } satisfies PluginInstalled);
    }),
  );

  app.delete(
    '/api/admin/plugins/:name',
    unaudited('recorded in every organization by the handler: a plugin of the installation affects them all'),
    guarded(async (c, s) => {
      await needInstallationAdmin(s.userId);
      const setup = pluginSetup();
      const name = c.req.param('name') ?? '';
      removePlugin({ name, installedDir: setup.installedDir });
      await everywhere(s.userId, 'plugin.remove', name, {});
      return c.json({ ok: true });
    }),
  );

  app.get(
    '/api/admin/installation',
    guarded(async (c, s) => {
      await needInstallationAdmin(s.userId);
      return c.json({ organizations: await listOrganizations(db), mail: Boolean(options.mailer) } satisfies InstallationAdmin);
    }),
  );

  /** The installation's people, by name, a page at a time; q finds a name or an email. */
  app.get(
    '/api/admin/people',
    guarded(async (c, s) => {
      await needInstallationAdmin(s.userId);
      const limit = Number(c.req.query('limit'));
      return c.json((await listPeople(db, { q: c.req.query('q'), after: c.req.query('after'), ...(Number.isFinite(limit) && limit > 0 ? { limit } : {}) })) satisfies PeoplePage);
    }),
  );

  app.post(
    '/api/admin/organizations',
    // A new organization: its entry goes to its own log.
    audited('organization.create', async (r) => {
      const org = typeof r['id'] === 'string' ? await findOrganization(db, r['id']).catch(() => null) : null;
      return org ? { organizations: [org.id] } : {};
    }),
    guarded(async (c, s) => {
      await needInstallationAdmin(s.userId);
      const b = await body(c);
      const org = await createOrganization(db, { name: str(b, 'name') ?? '', ...(str(b, 'id') ? { slug: str(b, 'id')! } : {}) });
      return c.json({ id: org.slug, name: org.name });
    }),
  );

  /** A one-time link to set a new password, for installations without email. */
  app.post(
    '/api/admin/people/reset-link',
    // A reset link is installation-wide; it is recorded in every organization the person belongs to. For someone
    // in none (another installation admin), in those of the admin who made it: the link lets them set that password.
    audited('person.reset_link', async (_r, b, actorId) => {
      if (typeof b['email'] !== 'string') return {};
      const ofPerson = await organizationsOfPerson(db, { email: b['email'] });
      return { organizations: ofPerson.length ? ofPerson : await organizationsOfPerson(db, { userId: actorId }) };
    }),
    guarded(async (c, s) => {
      await needInstallationAdmin(s.userId);
      const email = str(await body(c), 'email') ?? '';
      const reset = await createPasswordReset(db, email);
      if (!reset) throw new UserError(`Nobody has the email ${email}.`, 'not_found', 'person.not_found', { p1: email });
      return c.json({ email: reset.email, url: `${options.publicUrl}/reset/${reset.token}`, expires_at: reset.expiresAt.toISOString() } satisfies ResetLink);
    }),
  );
}
