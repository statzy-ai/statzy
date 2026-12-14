import { audit } from '../../audit.js';
import { UserError } from '../../errors.js';
import { Dashboards, type Visibility } from '../../dashboards/service.js';
import { DashboardComments, seesDraft } from '../../dashboards/comments.js';
import { TeamShares } from '../../dashboards/team-shares.js';
import { layoutOf } from '../../dashboards/layout.js';
import { bundleOf, TeamComponents } from '../../team-components.js';
import { teamDesignChoices } from '../../design-systems.js';
import { body, str, type ApiApp } from '../kit.js';
import { numberNodes } from '../../dashboards/nodes.js';
import { approveBundle, readPage, type PageFile } from '../../pages.js';
import { savePage } from '../../page-upload.js';
import { pageView } from '../pages.js';
import { TouchEditSchema } from '../../dashboards/touch.js';
import { script, type RouteContext } from './context.js';
import { enabledPlugins, offeredTemplates, tryTemplate } from '../../plugin-templates.js';
import { toLanguage, type Language } from '../../shared/languages.js';
import type { Translations } from '../../dashboards/texts.js';
import { translateTexts } from '../../dashboards/translate.js';
import type { Principal } from '../../auth.js';
import type {
  AssetInfo,
  ComponentExample,
  ComponentSpec,
  Dashboard,
  DashboardAccess,
  DashboardComparison,
  DashboardCopy,
  DashboardSummary,
  DashboardTexts,
  DashboardVersions,
  DraftPresence,
  PageSaved,
  Published,
  RecentDashboard,
  SourceInfo,
  TextsSaved,
  TextsTranslated,
} from '../../shared/api/dashboards.js';
import type { DesignChoices } from '../../shared/api/design.js';
import type { DashboardVisits } from '../../shared/api/readership.js';
import type { TemplateGallery, TemplateTried } from '../../shared/api/templates.js';

/** A page's files as an upload sends them: each with its path and its bytes in base64, or one zip in base64. */
function uploadedPage(b: Record<string, unknown>): { files?: PageFile[]; zip?: Buffer } {
  if (typeof b['zip'] === 'string') return { zip: Buffer.from(b['zip'], 'base64') };
  if (Array.isArray(b['files'])) {
    return {
      files: b['files'].flatMap((f) => {
        const r = f && typeof f === 'object' ? (f as Record<string, unknown>) : {};
        return typeof r['path'] === 'string' && typeof r['data'] === 'string' ? [{ path: r['path'], content: Buffer.from(r['data'], 'base64') }] : [];
      }),
    };
  }
  throw new UserError('Send the page: its files, or a zip.', 'invalid', 'page.nothing');
}

/** Dashboards: areas, archive and restore, templates, the list and one dashboard, pages, versions, components, editing, publishing and access. */
export function dashboardRoutes(app: ApiApp, k: RouteContext) {
  const { services, db, withTeam, followedFilters, versionOf, options } = k;

  /** The team's areas, to file a dashboard under. */
  app.get('/api/areas', async (c) => {
    const ctx = withTeam(c);
    return c.json({ areas: await ctx.dashboards.areas() });
  });

  /** Archive, restore, delete for good, duplicate and move: each is recorded in the audit log. */
  const housekeeping = (
    path: string,
    method: 'post' | 'put' | 'delete',
    action: string,
    run: (ctx: { dashboards: Dashboards }, name: string, b: Record<string, unknown>) => Promise<{ name: string } & Record<string, unknown>>,
    details: (result: Record<string, unknown>, name: string) => Record<string, unknown> = () => ({}),
  ) => {
    app[method](path, async (c) => {
      const ctx = withTeam(c);
      const name = c.req.param('name') ?? '';
      const result = await run(ctx, name, method === 'delete' ? {} : await body(c));
      const who = ctx.session.principal!;
      await audit(db, { organizationId: who.organizationId, teamId: who.teamId, actorId: who.userId, action, target: result.name, details: details(result, name) });
      return c.json(result);
    });
  };

  housekeeping('/api/dashboards/:name/archive', 'post', 'dashboard.archive', (ctx, name) => ctx.dashboards.archive(name), (r) => ({ title: r['title'] }));

  housekeeping('/api/dashboards/:name/restore', 'post', 'dashboard.restore', (ctx, name) => ctx.dashboards.restore(name), (r) => ({ title: r['title'] }));

  housekeeping('/api/dashboards/:name', 'delete', 'dashboard.delete', (ctx, name) => ctx.dashboards.remove(name), (r) => ({ title: r['title'] }));

  // Offered as a template of the team, with what it is good for; or no longer.
  housekeeping(
    '/api/dashboards/:name/template',
    'put',
    'dashboard.template',
    (ctx, name, b) => ctx.dashboards.setTemplate(name, typeof b['note'] === 'string' ? b['note'] : ''),
    (r) => ({ title: r['title'], note: r['note'] }),
  );

  housekeeping('/api/dashboards/:name/template', 'delete', 'dashboard.untemplate', (ctx, name) => ctx.dashboards.setTemplate(name, null), (r) => ({ title: r['title'] }));

  /** The template gallery: the team's own and those other teams share with it, each with the shape of its page. */
  app.get('/api/templates', async (c) => {
    const ctx = withTeam(c);
    const shares = new TeamShares(services, ctx.session.principal!);
    // Each share is checked once, and every template read at once.
    const shared = (await shares.receivedTemplates()).map((tpl) => ({
      id: tpl.id,
      title: tpl.title,
      team: tpl.team,
      shared_by: tpl.shared_by,
      shared_at: tpl.shared_at,
      description: tpl.doc.description ?? null,
      layout: layoutOf(tpl.doc.html, tpl.doc.tabs, (tag) => services.plugins.componentKind(tag)),
    }));
    // And those plugins offer (template packs), for every team but those that need a plugin the team has not enabled.
    const plugins = offeredTemplates(services.plugins, await enabledPlugins(db, ctx.session.principal!.teamId));
    return c.json({ team: await ctx.dashboards.templates(), shared, plugins } satisfies TemplateGallery);
  });

  /** A plugin's template tried on its sample data: the sample's tables, its datasets and its dashboard, as a draft. */
  app.post('/api/templates/plugins/:plugin/:id/try', async (c) => {
    const ctx = withTeam(c);
    const who = ctx.session.principal!;
    return c.json((await tryTemplate(services, who, await enabledPlugins(db, who.teamId), c.req.param('plugin') ?? '', c.req.param('id') ?? '')) satisfies TemplateTried);
  });

  housekeeping(
    '/api/dashboards/:name/duplicate',
    'post',
    'dashboard.duplicate',
    async (ctx, name, b) => (await ctx.dashboards.duplicate(name, { name: str(b, 'name')?.trim() || undefined, copyLabel: str(b, 'copy_label') ?? 'copy' })) satisfies DashboardCopy,
    (r) => ({ from: r['from'] }),
  );

  housekeeping(
    '/api/dashboards/:name/area',
    'put',
    'dashboard.move',
    (ctx, name, b) => ctx.dashboards.move(name, typeof b['area'] === 'string' && b['area'] ? b['area'] : null),
    (r) => ({ area: r['area'] }),
  );

  app.get('/api/dashboards', async (c) => {
    const ctx = withTeam(c);
    const scope = c.req.query('scope');
    return c.json(
      await ctx.dashboards.list({
        scope: scope === 'mine' || scope === 'team' || scope === 'shared' || scope === 'favourites' || scope === 'archived' ? scope : 'all',
        ...(c.req.query('q') ? { query: c.req.query('q')! } : {}),
        ...(c.req.query('area') ? { area: c.req.query('area')! } : {}),
      }) satisfies { dashboards: DashboardSummary[] },
    );
  });

  /** The dashboards the person opened last in this team, kept with their account: they follow them to every browser. */
  app.get('/api/recent-dashboards', async (c) => {
    const ctx = withTeam(c);
    return c.json({ dashboards: await ctx.dashboards.recent() } satisfies { dashboards: RecentDashboard[] });
  });

  /** Kept among the person's favourites, or no longer. */
  for (const [method, on] of [
    ['put', true],
    ['delete', false],
  ] as const) {
    app[method]('/api/dashboards/:name/favourite', async (c) => {
      const ctx = withTeam(c);
      return c.json(await ctx.dashboards.setFavourite(c.req.param('name'), on));
    });
  }

  /** The images uploaded to it (a logo, a picture), for those who may change it. */
  app.get('/api/dashboards/:name/assets', async (c) => {
    const ctx = withTeam(c);
    return c.json({ assets: (await ctx.dashboards.assets(c.req.param('name'))) satisfies AssetInfo[] });
  });

  /** An image for its pages to show: the body is the image itself, ?name= its file's name. */
  app.post('/api/dashboards/:name/assets', async (c) => {
    const ctx = withTeam(c);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    return c.json((await ctx.dashboards.addAsset(c.req.param('name'), c.req.query('name') ?? 'image', bytes)) satisfies AssetInfo);
  });

  app.delete('/api/dashboards/:name/assets/:id', async (c) => {
    const ctx = withTeam(c);
    return c.json(await ctx.dashboards.removeAsset(c.req.param('name'), c.req.param('id')));
  });

  /** How often it was opened in the last 30 or 90 days, for those who may change it. */
  app.get('/api/dashboards/:name/usage', async (c) => {
    const ctx = withTeam(c);
    return c.json((await ctx.dashboards.usage(c.req.param('name'), c.req.query('days') === '90' ? 90 : 30)) satisfies DashboardVisits);
  });

  app.get('/api/dashboards/:name', async (c) => {
    const ctx = withTeam(c);
    const read = await ctx.dashboards.get(c.req.param('name'), versionOf(c.req.query('version')));
    const who = ctx.session.principal!;
    // In the reader's language (?lang=) when the page has translations into it. An editor's draft stays as written,
    // since what they touch is saved as written, unless they preview a language (?preview=1).
    const lang = toLanguage(c.req.query('lang'));
    const translating = lang !== null && (read.version.kind === 'published' || !read.can_edit || c.req.query('preview') === '1');
    const shown = await ctx.dashboards.inLanguage(read.doc, translating ? lang : null);
    const { texts, ...doc } = shown.doc;
    const dashboard = { ...read, doc };
    // What the answer needs besides the dashboard does not depend on itself: it is read at once.
    const [, region, framePlugins, design, components, comments, assets, page, defaultView] = await Promise.all([
      // Reading it in the app (?open=1, sent by the reading view) is kept with the person: their recents, and the
      // team's usage (a visit counts once in half an hour). Loading it to copy its look or pin an answer is not a read.
      c.req.query('open') === '1' ? ctx.dashboards.opened(c.req.param('name')) : null,
      ctx.dashboards.regionOf(dashboard.doc),
      ctx.dashboards.framePlugins(),
      ctx.dashboards.designOf(dashboard.doc),
      ctx.dashboards.ownComponents(dashboard.version.kind, '/api/components/own/{mode}.js'),
      DashboardComments.openCount(db, who.teamId, c.req.param('name'), seesDraft(dashboard)),
      ctx.dashboards.assetsOf(c.req.param('name'), dashboard.doc),
      pageView(db, services.pool.box, dashboard.doc, {
        teamId: who.teamId,
        ...(dashboard.can_edit || who.role === 'lead' ? { detail: { lead: who.role === 'lead' } } : {}),
      }),
      ctx.dashboards.defaultView(c.req.param('name')),
    ]);
    return c.json({
      ...dashboard,
      // The page as the frame draws it: every element numbered, so a selection can name it.
      frame_html: numberNodes(dashboard.doc.html),
      frame_plugins: framePlugins,
      // Data the page lets people change (its "edits"): any member but a viewer.
      can_change_data: who.role !== 'viewer',
      filter_deps: followedFilters(dashboard.doc),
      // Numbers, dates and money as the team reads them.
      locale: region.locale,
      currency: region.currency,
      // Colors, type and styles: the design system its look names, else the team's; null for the platform's look.
      design,
      // The team's own components, as this version draws them: the frame's script, by its address and hash.
      frame_components: components,
      // Threads of comments on its blocks still open.
      open_comments: comments,
      // The images its page shows (pt-image), as data: addresses: the frame loads nothing from anywhere.
      assets,
      // A page made outside the platform: where its files are, and for editors what they are.
      page,
      // The person's own default view: the app opens the page on it.
      default_view: defaultView,
      // The language it is written in, the one it is shown in when translated, and those it has translations into.
      language: { written: shown.written, translated: shown.translated, available: Object.keys(texts ?? {}).filter((l): l is Language => toLanguage(l) === l) },
    } satisfies Dashboard);
  });

  /** The texts people read in the latest draft, and its translations: for those who may change it. */
  app.get('/api/dashboards/:name/texts', async (c) => {
    const ctx = withTeam(c);
    return c.json((await ctx.dashboards.texts(c.req.param('name'))) satisfies DashboardTexts);
  });

  /** Translations set by hand (an empty one taken out, null for a whole language), or the language the page is written in. */
  app.put('/api/dashboards/:name/texts', async (c) => {
    const ctx = withTeam(c);
    const b = await body(c);
    const language = b['language'] === null ? null : b['language'] === undefined ? undefined : toLanguage(String(b['language']));
    if (language === null && b['language'] !== null) throw new UserError('Choose a language of the platform.', 'invalid', 'dashboard.texts_language');
    const raw = b['texts'];
    const texts: Partial<Record<Language, Translations | null>> = {};
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [code, entries] of Object.entries(raw as Record<string, unknown>)) {
        const l = toLanguage(code);
        if (!l || l !== code) continue;
        if (entries === null) texts[l] = null;
        else if (entries && typeof entries === 'object' && !Array.isArray(entries)) {
          texts[l] = Object.fromEntries(Object.entries(entries as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'));
        }
      }
    }
    const base = typeof b['base_version'] === 'number' ? b['base_version'] : undefined;
    return c.json((await ctx.dashboards.setTexts(c.req.param('name'), { language, texts }, base, 'web')) satisfies TextsSaved);
  });

  /** The latest draft's texts put in a language by the team's model: those not translated yet, or all of them. */
  app.post('/api/dashboards/:name/texts/translate', async (c) => {
    const ctx = withTeam(c);
    const b = await body(c);
    const lang = toLanguage(str(b, 'language'));
    if (!lang || lang !== str(b, 'language')) throw new UserError('Choose a language of the platform.', 'invalid', 'dashboard.texts_language');
    const base = typeof b['base_version'] === 'number' ? b['base_version'] : undefined;
    const translator = (who: Principal, request: Parameters<typeof translateTexts>[2]) =>
      translateTexts({ db, box: services.pool.box, timeZone: services.timeZone }, { organizationId: who.organizationId, teamId: who.teamId, userId: who.userId }, request, options.ai?.model);
    return c.json((await ctx.dashboards.translate(c.req.param('name'), lang, { all: b['all'] === true, baseVersion: base }, translator)) satisfies TextsTranslated);
  });

  /**
   * A page made outside the platform, uploaded: its files (base64), or a zip.
   * It becomes a draft of a new dashboard, or of the one named, which keeps
   * what it had unless the page's manifest says otherwise.
   */
  app.post('/api/pages', async (c) => {
    const ctx = withTeam(c);
    const b = await body(c);
    const page = readPage(uploadedPage(b));
    const saved = await savePage(
      db,
      ctx.dashboards,
      ctx.session.principal!,
      page,
      {
        name: str(b, 'name'),
        title: str(b, 'title'),
        area: str(b, 'area'),
        ...(typeof b['base_version'] === 'number' ? { baseVersion: b['base_version'] } : {}),
      },
      'web',
    );
    return c.json(saved satisfies PageSaved, saved.status === 'created' ? 201 : 200);
  });

  /** A team lead allows the page a dashboard draws: it may then reach the sites it names and open links. */
  app.post('/api/dashboards/:name/page/allow', async (c) => {
    const ctx = withTeam(c);
    const who = ctx.session.principal!;
    const name = c.req.param('name');
    const bundle = str(await body(c), 'bundle') ?? '';
    // Only page files this dashboard draws, in a version the lead can see.
    const drawn = new Set<string>();
    for (const ref of ['draft', 'published'] as const) {
      try {
        const d = await ctx.dashboards.get(name, ref);
        if (d.doc.page) drawn.add(d.doc.page.bundle);
      } catch (err) {
        if (!(err instanceof UserError)) throw err;
      }
    }
    if (!drawn.has(bundle)) throw new UserError(`"${name}" does not draw these page files.`, 'not_found', 'page.not_found');
    const info = await approveBundle(db, who, bundle);
    await audit(db, { organizationId: who.organizationId, teamId: who.teamId, actorId: who.userId, action: 'page.allow', target: name, details: { sites: info.sites, files: info.files } });
    return c.json({ allowed: true, sites: info.sites });
  });

  /** The versions of a dashboard and what each changed. */
  app.get('/api/dashboards/:name/versions', async (c) => {
    const ctx = withTeam(c);
    // ?before=N: the versions older than N, for a list that shows older ones on request.
    const before = Number(c.req.query('before'));
    return c.json((await ctx.dashboards.history(c.req.param('name'), 50, Number.isInteger(before) && before > 0 ? before : undefined)) satisfies DashboardVersions);
  });

  /** What changes between two versions: ?from= (the published one if left out) and ?to= (the draft if left out). */
  app.get('/api/dashboards/:name/compare', async (c) => {
    const ctx = withTeam(c);
    const number = (s: string | undefined) => (s && /^[1-9]\d{0,5}$/.test(s) ? Number(s) : undefined);
    return c.json((await ctx.dashboards.compare(c.req.param('name'), number(c.req.query('from')), number(c.req.query('to')))) satisfies DashboardComparison);
  });

  /** Where a data source comes from: its dataset, parameters and query. */
  app.get('/api/dashboards/:name/sources/:source', async (c) => {
    const ctx = withTeam(c);
    return c.json((await ctx.dashboards.sourceInfo(c.req.param('name'), versionOf(c.req.query('version')), c.req.param('source'))) satisfies SourceInfo);
  });

  /** The design systems this team's dashboards can be drawn with, and the team's default. */
  app.get('/api/design-systems', async (c) => {
    const ctx = withTeam(c);
    return c.json((await teamDesignChoices(services.db, ctx.session.principal!.teamId)) satisfies DesignChoices);
  });

  /** A frame's script with the team's own components: as drafts draw them, or as published pages do. */
  app.get('/api/components/own/:file', async (c) => {
    const ctx = withTeam(c);
    const mode = c.req.param('file') === 'draft.js' ? 'draft' : c.req.param('file') === 'published.js' ? 'published' : null;
    if (!mode) return c.notFound();
    return script(c, await ctx.dashboards.ownComponentsCode(mode));
  });

  /** One version of a component of the team, alone: what its review shows drawn. */
  app.get('/api/components/own/:tag/:file', async (c) => {
    const ctx = withTeam(c);
    const version = /^(\d{1,6})\.js$/.exec(c.req.param('file'))?.[1];
    if (!version) return c.notFound();
    const one = await new TeamComponents(db, ctx.session.principal!.teamId).version(c.req.param('tag'), Number(version));
    return script(c, bundleOf([one])?.code ?? null);
  });

  /** The components this team's dashboards can use, with their attributes: the controls to set them by hand. */
  app.get('/api/components', async (c) => {
    const ctx = withTeam(c);
    // With ?examples=1, each one's example and the sample data it reads, for the studio's library to draw.
    if (c.req.query('examples') === '1') {
      return c.json({
        components: (await ctx.dashboards.componentExamples()).map(({ tag, title, description, attributes, example, sample }) => ({ tag, title, description, attributes, example: example ?? '', sample })),
      } satisfies { components: ComponentExample[] });
    }
    return c.json({
      components: (await ctx.dashboards.components()).map((spec) => ({ tag: spec.tag, title: spec.title, description: spec.description, attributes: spec.attributes })),
    } satisfies { components: ComponentSpec[] });
  });

  /** A change made by touching the draft: a text, a block's place or width, a copy, a removal, a component's attributes. */
  app.post('/api/dashboards/:name/edit', async (c) => {
    const ctx = withTeam(c);
    const b = await body(c);
    const edit = TouchEditSchema.safeParse(b['edit']);
    const base = b['base_version'];
    if (!edit.success || typeof base !== 'number' || !Number.isInteger(base)) return c.json({ error: 'Send an edit and the draft version it applies to.', code: 'edit.bad_request', params: {} }, 400);
    const label = str(b, 'copy_label')?.trim().slice(0, 20) || 'copy';
    // force: made over a change someone else made to the same block meanwhile, once the person chose to keep theirs.
    const saved = await ctx.dashboards.touch(c.req.param('name'), edit.data, base, label, b['force'] === true);
    return c.json({ version: saved.version });
  });

  /**
   * A window with the draft open says it is still there: the newest draft
   * version, who saved it, and who else has it open and edits which block.
   * `gone` says the window closed.
   */
  app.post('/api/dashboards/:name/presence', async (c) => {
    const ctx = withTeam(c);
    const b = await body(c);
    const client = str(b, 'client');
    if (!client || !/^[\w-]{8,64}$/.test(client)) return c.json({ error: "Send the window's id as client.", code: 'presence.client', params: {} }, 400);
    return c.json(
      await ctx.dashboards.presence(c.req.param('name'), {
        client,
        editing: b['editing'] === true,
        block: typeof b['block'] === 'string' ? b['block'] : null,
        gone: b['gone'] === true,
      }) satisfies DraftPresence,
    );
  });

  /** Saves an earlier version as the new draft: undo and redo. */
  app.post('/api/dashboards/:name/revert', async (c) => {
    const ctx = withTeam(c);
    const b = await body(c);
    const version = b['version'];
    const base = b['base_version'];
    if (typeof version !== 'number' || !Number.isInteger(version) || (base !== undefined && (typeof base !== 'number' || !Number.isInteger(base)))) {
      return c.json({ error: 'Send the version to go back to.', code: 'revert.version', params: {} }, 400);
    }
    const saved = await ctx.dashboards.revert(c.req.param('name'), version, base as number | undefined);
    return c.json({ version: saved.version });
  });

  app.post('/api/dashboards/:name/publish', async (c) => {
    const ctx = withTeam(c);
    const b = await body(c);
    const visibility = b['visibility'];
    // The draft version the person reviewed: a newer draft is not published in its place.
    const version = b['version'];
    if (visibility !== 'private' && visibility !== 'area' && visibility !== 'team') return c.json({ error: 'visibility must be private, area or team.', code: 'publish.visibility', params: {} }, 400);
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
      return c.json({ error: 'Send the draft version you reviewed.', code: 'publish.version', params: {} }, 400);
    }
    const done = await ctx.dashboards.publish(c.req.param('name'), visibility as Visibility, version);
    const who = ctx.session.principal!;
    await audit(db, {
      organizationId: who.organizationId,
      teamId: who.teamId,
      actorId: who.userId,
      action: 'dashboard.publish',
      target: done.name,
      details: { visibility: done.visibility, version: done.version },
    });
    return c.json(done satisfies Published);
  });

  /** Who sees and edits a dashboard, for its owner and the team's leads. */
  app.get('/api/dashboards/:name/access', async (c) => {
    const ctx = withTeam(c);
    return c.json((await ctx.dashboards.access(c.req.param('name'))) satisfies DashboardAccess);
  });

  /** Changes who edits it and who is granted access; recorded in the activity log. */
  app.put('/api/dashboards/:name/access', async (c) => {
    const ctx = withTeam(c);
    const b = await body(c);
    const done = await ctx.dashboards.setAccess(c.req.param('name'), {
      ...(b['edit_policy'] !== undefined ? { editPolicy: b['edit_policy'] } : {}),
      ...(b['grants'] !== undefined ? { grants: b['grants'] } : {}),
      ...(b['before'] !== undefined ? { before: b['before'] } : {}),
    });
    const who = ctx.session.principal!;
    await audit(db, {
      organizationId: who.organizationId,
      teamId: who.teamId,
      actorId: who.userId,
      action: 'dashboard.access',
      target: done.name,
      details: {
        edit_policy: done.edit_policy,
        granted: done.members.filter((m) => m.grant).map((m) => `${m.email}:${m.grant}`),
      },
    });
    return c.json(done satisfies DashboardAccess);
  });
}
