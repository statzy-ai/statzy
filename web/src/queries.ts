import { useMemo } from 'react';
import { activeTeamId, api, chat, isApiError, sharing, teamSharing, views, type ComponentSpec, type DashboardAccess, type DashboardSummary, type DashboardTeams } from './api';
import { invalidate, invalidateOn, ON_OPEN, readQuery, setQueryData, useQuery, type Query } from './lib/query';
import type { DashboardScope } from '../../src/shared/api/dashboards';

/**
 * The reads several parts of the app share, each under one key: asked once
 * however many show it, and read again when a change through the API touches
 * it (the rules below). The active team is the second part of every key, so a
 * part of the page that stays while the team changes (the menu) reads the new
 * team's; the cache is also cleared then (App.tsx).
 */

// An organization's or a team's assistant settings change it (turning it on, its models, a budget).
invalidateOn(/^\/api\/admin\/orgs\/[^/]+(\/teams\/[^/]+)?\/ai(\/|$)/, ['chatStatus'], ['chatModels']);

// What adds, removes, renames, moves or publishes a dashboard (the sample data makes one too): the lists read again.
// Editing a draft does not, nor do comments, views or deliveries; a star changes the lists in place (markFavourite).
// The assistant's edits come from its answers (api/chat.ts).
// The template gallery lists the team's templates, so the same changes read it again.
invalidateOn(
  /^\/api\/pages$|^\/api\/files\/sample$|^\/api\/dashboards\/[^/]+(\/(duplicate|area|archive|restore|template|publish|revert|access))?$|^\/api\/chat\/[^/]+\/(pin|undo|actions\/[^/]+)$/,
  ['dashboards'],
  ['templates'],
);

// A plugin installed, removed, or turned on or off for a team: the templates it offers and the components it draws.
invalidateOn(/^\/api\/admin\/plugins(\/|$)|^\/api\/admin\/teams\/[^/]+\/[^/]+\/plugins\//, ['templates'], ['components']);
// A team's own component proposed, approved, rejected or deleted.
invalidateOn(/^\/api\/admin\/teams\/[^/]+\/[^/]+\/components(\/|$)/, ['components']);

/*
 * The administration's pages keep what they read under ['admin', …], and any change made there reads again those on
 * screen: the page itself, and those of other tabs. Archiving is the exception: the usage page archives many, one
 * after the other, and reads once at the end. A page about one thing (a guide, a component) keeps it under a key of
 * its own and reads it again itself: the change may be that it is gone.
 */
invalidateOn(/^\/api\/admin\/(?!teams\/[^/]+\/[^/]+\/dashboards\/)/, ['admin']);

// The team's data: its connections and datasets, the files that are its tables, the metrics said over its datasets
// (certified for a version of one) and its calendar. Trying a query or a metric changes nothing.
invalidateOn(/^\/api\/datasets\/(?!preview$)/, ['teamData'], ['metrics']);
invalidateOn(/^\/api\/files([/?]|$)/, ['files'], ['teamData'], ['createOptions']);
invalidateOn(/^\/api\/admin\/teams\/[^/]+\/[^/]+\/(connections|datasets|areas|members)(\/|$)/, ['teamData'], ['files'], ['metrics']);
invalidateOn(/^\/api\/metrics(\/(?!preview$)|$)/, ['metrics']);
invalidateOn(/^\/api\/events(\/|$)/, ['events']);

// What a dashboard's look and its menu offer: the organization's design systems and the team's areas.
invalidateOn(/^\/api\/admin\/.*\/design-systems?(\/|$)/, ['designSystems']);
invalidateOn(/^\/api\/admin\/teams\/[^/]+\/[^/]+\/areas(\/|$)/, ['areas']);
// A dashboard's saved views, listed in its menu and offered for a delivery.
invalidateOn(/^\/api\/dashboards\/[^/]+\/views(\/|$)/, ['views']);

// The person's own: the notes the assistant keeps (one it proposed is saved by confirming its card), their tokens and
// their accounts in the team's applications.
invalidateOn(/^\/api\/assistant\/notes$|^\/api\/chat\/[^/]+\/actions\/[^/]+$/, ['assistantNotes']);
invalidateOn(/^\/api\/tokens(\/|$)/, ['tokens']);
invalidateOn(/^\/api\/me\/apps\/|^\/api\/admin\/teams\/[^/]+\/[^/]+\/apps(\/|$)/, ['myApps']);

/** Whether the assistant is on for the person, and what the team spent of its budget. */
export function useChatStatus() {
  return useQuery(['chatStatus', activeTeamId()], () => chat.status(), { staleMs: 60_000 });
}

export type { DashboardScope };

/** The dashboards of one scope of the active team; null waits (nothing asks for them yet). */
export function useDashboards(scope: DashboardScope | null): Query<DashboardSummary[]> {
  return useQuery(scope ? ['dashboards', activeTeamId(), scope] : null, () => api.dashboards(scope ?? 'all', '').then((r) => r.dashboards));
}

/** Marks a dashboard a favourite (or not) in every list at once, without reading them again; the list of favourites is. */
export function markFavourite(name: string, on: boolean) {
  for (const scope of ['mine', 'team', 'shared', 'archived', 'all'] as const)
    setQueryData<DashboardSummary[] | undefined>(['dashboards', activeTeamId(), scope], (list) => list?.map((d) => (d.name === name ? { ...d, favourite: on } : d)));
  invalidate(['dashboards', activeTeamId(), 'favourites']);
}

/** The template gallery of the active team: its own templates, those other teams share with it and those plugins offer. Off: not shown. */
export function useTemplates(on: boolean) {
  return useQuery(on ? ['templates', activeTeamId()] : null, () => api.templates());
}

/** How long what changes seldom is taken as it was read: five minutes. */
const SELDOM = { staleMs: 5 * 60_000 };

/** The models the team may choose for a conversation. */
export function useChatModels() {
  return useQuery(['chatModels', activeTeamId()], () => chat.models(), { staleMs: 60_000 });
}

/** What the person may name with @ in a message: read the first time they type one (off: not asked). */
export function useMentionables(on: boolean) {
  return useQuery(on ? ['mentionables', activeTeamId()] : null, () => chat.mentionables(), SELDOM);
}

/** The same, for a message about to be sent. */
export const readMentionables = () => readQuery(['mentionables', activeTeamId()], () => chat.mentionables(), SELDOM.staleMs);

/** The saved views of a dashboard: the person's own, and those an editor shared. */
export function useViews(name: string) {
  return useQuery(['views', activeTeamId(), name], () => views.list(name).then((r) => r.views), ON_OPEN);
}

/** The components with an example of each, for the library of the studio. */
export function useComponentExamples() {
  return useQuery(['components', activeTeamId(), 'examples'], () => api.componentExamples().then((r) => r.components), SELDOM);
}

/** The design systems the active team's dashboards can pick. Off: not shown. */
export function useDesignSystems(on: boolean) {
  return useQuery(on ? ['designSystems', activeTeamId()] : null, () => api.designSystems(), SELDOM);
}

/** Where the active team's data comes from: its connections and datasets, and what the person may do with them. */
export function useTeamData() {
  return useQuery(['teamData', activeTeamId()], () => api.teamData(), ON_OPEN);
}

/** The components the active team's dashboards can use, with their attributes: they change only with plugins and the team's own components. */
export function useComponents(on: boolean): Query<ComponentSpec[]> {
  return useQuery(on ? ['components', activeTeamId()] : null, () => api.components().then((r) => r.components), SELDOM);
}

/*
 * A dashboard's share tab: each panel reads its part under the dashboard's name, and reads it again itself after a
 * change it makes. `version` (who the published version is for: its number and visibility) is part of the keys:
 * published again, or for other people, who a delivery can go to, who sees it and whether it can be shared may have
 * moved, and the panels read again.
 */

/** A read the person may not be allowed: refused (403), it is null, and the panel showing it hides. */
function unlessRefused<T>(read: Promise<T>): Promise<T | null> {
  return read.catch((err: unknown) => {
    if (isApiError(err, 403)) return null;
    throw err;
  });
}

/** A dashboard's deliveries and alerts, with who they can go to; null for someone who may not schedule it. */
export function useSchedules(name: string, version: string) {
  return useQuery(['schedules', activeTeamId(), name, version], () => unlessRefused(api.schedules(name)));
}

/** Who sees and edits a dashboard, and why; `set` keeps what a change answered, without reading it again. */
export function useDashboardAccess(name: string, version: string) {
  const key = ['access', activeTeamId(), name, version];
  return { ...useQuery(key, () => api.access(name)), set: (access: DashboardAccess) => setQueryData(key, () => access) };
}

/**
 * The other teams a dashboard is shared with, and those it can be; null for someone who may not share it. `set`
 * keeps what a change answered.
 */
export function useTeamShares(name: string, version: string) {
  const key = ['teamShares', activeTeamId(), name, version];
  return { ...useQuery(key, () => unlessRefused(teamSharing.forDashboard(name))), set: (page: DashboardTeams) => setQueryData(key, () => page) };
}

/** A published dashboard's links and embeds; unpublished, it has none to read. */
export function useShareLinks(name: string, published: boolean) {
  return useQuery(published ? ['shareLinks', activeTeamId(), name] : null, () => sharing.links(name));
}

// "Send it to me" on a dashboard adds to the person's own deliveries, listed on their security page too; both can
// stop one, or start it again.
invalidateOn(/^\/api\/dashboards\/[^/]+\/subscriptions$|^\/api\/schedules\/[^/]+$/, ['myDeliveries'], ['personalDeliveries']);

/** Every delivery the person sends to themselves, of the active team's dashboards; without a team, none. */
export function useMyDeliveries() {
  return useQuery(['myDeliveries', activeTeamId()], () => unlessRefused(api.myDeliveries()).then((r) => r?.deliveries ?? []));
}

// Asked as the app starts (main.tsx), kept for the first page that needs them (api/account.ts).
export { installationOptions, startOptions } from './api';

/** Every dashboard the person can open in the active team: theirs, the team's and those shared with them. Off: no team yet. */
export function useLibrary(on = true): { data: DashboardSummary[] | undefined; error: string } {
  const mine = useDashboards(on ? 'mine' : null);
  const team = useDashboards(on ? 'team' : null);
  const shared = useDashboards(on ? 'shared' : null);
  const data = useMemo(() => {
    if (!mine.data || !team.data || !shared.data) return undefined;
    const all = new Map<string, DashboardSummary>();
    for (const d of [...mine.data, ...team.data, ...shared.data]) all.set(d.name, d);
    return [...all.values()];
  }, [mine.data, team.data, shared.data]);
  return { data, error: mine.error || team.error || shared.error };
}
