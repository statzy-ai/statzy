/** Dashboards: the library, a dashboard, its data and its versions; and the calls of the web app's pages (api). */
import type { Language } from '../i18n';
import { t } from '../i18n';
import { type CreatedToken, type Me, type MyAppAccount, type PersonalTokens, type SecondStep } from './account';
import { enc, request } from './client';
import { type CommentInput, type CommentList, type CommentThread } from './comments';
import { type DesignChoices } from './design';
import { type AlertCheckResult, type AlertCondition, type DashboardSchedules, type DeliveryTest, type Frequency, type PersonalDeliveries, type PersonalDelivery, type Schedule, type ScheduleInput } from './schedules';
import type { Visibility } from '../../../src/shared/api/access';
import type {
  AssetInfo,
  ComponentExample,
  ComponentSpec,
  Dashboard,
  DashboardAccess,
  DashboardComparison,
  DashboardData,
  DashboardSummary,
  DashboardTexts,
  DashboardVersions,
  DataEdited,
  DraftPresence,
  PageSaved,
  Published,
  SharedTemplate,
  SourceInfo,
  TeamData,
  TeamTemplate,
  TextsSaved,
  TextsTranslated,
  TouchEdit,
} from '../../../src/shared/api/dashboards';
export type {
  AssetInfo,
  ComponentAttribute,
  ComponentExample,
  ComponentSpec,
  Dashboard,
  DashboardAccess,
  DashboardComparison,
  DashboardData,
  DashboardFilter,
  DashboardLanguage,
  DashboardSummary,
  DashboardTexts,
  DashboardVersions,
  DataEdited,
  DraftPresence,
  DrillRows,
  FilterValues,
  FrameComponents,
  LayoutBlock,
  OutsidePage,
  OwnComponentAttribute,
  OwnComponentDetail,
  OwnComponentSummary,
  OwnComponentVersion,
  PageSaved,
  PageText,
  PendingPage,
  Published,
  SharedTemplate,
  SourceData,
  SourceInfo,
  TeamData,
  TeamTemplate,
  TextsSaved,
  TextsTranslated,
  TouchEdit,
} from '../../../src/shared/api/dashboards';
/** What the person clicked in the drawn dashboard, as the frame reports it. */
export type { FrameSelection } from '../../../src/shared/frame-protocol';
import type { NotificationItem, NotificationKind, NotificationPref } from '../../../src/shared/api/notifications';
import type { PluginTemplate, TemplateTried } from '../../../src/shared/api/templates';
export type { NotificationItem, NotificationKind, NotificationPref } from '../../../src/shared/api/notifications';
export type { Visibility } from '../../../src/shared/api/access';
import type { DashboardVisits } from '../../../src/shared/api/readership';
export type { DashboardVisits } from '../../../src/shared/api/readership';

/** Who a dashboard's published version is for, in a word or two: "Only me", "Area Sales", "Team". */
export function audienceLabel(d: { visibility: Visibility; area: { name: string } | null }): string {
  if (d.visibility === 'area') return t('home.card.area', { area: d.area?.name ?? '' });
  return t(d.visibility === 'team' ? 'home.card.team' : 'home.card.private');
}

export type { PluginTemplate, TemplateTried } from '../../../src/shared/api/templates';

/**
 * Where a dashboard is read from: in the app, through a share link, or shared with another team. Its data, its files
 * and the rows behind a figure hang from there (dataPaths): the pages ask for the addresses instead of writing them.
 */
export const dashboardBase = (name: string) => `/api/dashboards/${enc(name)}`;
export const linkBase = (token: string) => `/api/shared/${enc(token)}`;
export const teamShareBase = (id: string) => `/api/team-shares/${enc(id)}`;

/** The addresses under one of those bases, with the filters (and version, tab…) the page reads with. */
export function dataPaths(base: string) {
  return {
    data: (params: URLSearchParams) => `${base}/data?${params.toString()}`,
    pdf: (params: URLSearchParams) => `${base}/pdf?${params.toString()}`,
    /** A source's rows as CSV, or in a format a plugin adds (params format=…). */
    csv: (source: string, params: URLSearchParams) => `${base}/csv/${enc(source)}?${params.toString()}`,
    /** The rows behind a figure: a page of them, or all of them as a file. */
    drill: (name: string, query: string, page: { offset: number; limit: number }) => `${base}/drill/${enc(name)}?${query}&page.offset=${page.offset}&page.limit=${page.limit}`,
    drillFile: (name: string, query: string, format?: string) => `${base}/drill/${enc(name)}/csv?${query}${format ? `&format=${enc(format)}` : ''}`,
  };
}

export const api = {
  /** The person's own accounts in the team's applications. */
  myApps: () => request<{ apps: MyAppAccount[] }>('GET', '/api/me/apps'),
  /** Starts signing in to an application as oneself: the browser goes to the address returned. */
  connectApp: (name: string) => request<{ url: string }>('POST', `/api/me/apps/${enc(name)}/sign-in`, {}),
  disconnectApp: (name: string) => request<{ ok: true }>('DELETE', `/api/me/apps/${enc(name)}`),
  me: () => request<Me>('GET', '/api/me'),
  /** Keeps the person's interface language with their account: other browsers and their emails follow it. */
  setLanguage: (language: Language | null) => request<{ language: Language | null }>('PUT', '/api/me/language', { language }),
  login: (email: string, password: string) => request<{ ok: true } | SecondStep>('POST', '/api/auth/login', { email, password }),
  logout: () => request<{ ok: true }>('POST', '/api/auth/logout', {}),
  switchTeam: (team: string) => request<{ ok: true }>('POST', '/api/me/team', { team }),
  /** The bell: the person's latest notifications, of every team, and how many are unread. */
  notifications: () => request<{ items: NotificationItem[]; unread: number }>('GET', '/api/notifications'),
  readNotifications: (input: { ids: string[] } | { all: true }) => request<{ unread: number }>('POST', '/api/notifications/read', input),
  notificationPrefs: () => request<{ kinds: NotificationPref[] }>('GET', '/api/notifications/prefs'),
  /** In the bell (in_app), by email (comments only), as a push (mentions, replies, alerts), or several. */
  setNotificationPref: (kind: NotificationKind, change: { in_app?: boolean; email?: boolean; push?: boolean }) =>
    request<{ kinds: NotificationPref[] }>('PUT', '/api/notifications/prefs', { kind, ...change }),
  /** The installation's public key a browser subscribes to pushes with, and how many of the person's browsers take them. */
  pushKey: () => request<{ key: string; devices: number }>('GET', '/api/push'),
  /** This browser takes pushes for the person: its subscription as the browser gives it. */
  savePush: (subscription: PushSubscriptionJSON) => request<{ devices: number }>('POST', '/api/push/subscriptions', subscription),
  removePush: (endpoint: string) => request<{ devices: number }>('POST', '/api/push/subscriptions/remove', { endpoint }),
  dashboards: (scope: string, query: string) =>
    request<{ dashboards: DashboardSummary[] }>('GET', `/api/dashboards?scope=${encodeURIComponent(scope)}&q=${encodeURIComponent(query)}`),
  /** The dashboards the person opened last in the active team, kept with their account. */
  recentDashboards: () => request<{ dashboards: { name: string; title: string; at: string }[] }>('GET', '/api/recent-dashboards'),
  /** The images uploaded to a dashboard, for its editors. */
  assets: (name: string) => request<{ assets: AssetInfo[] }>('GET', `/api/dashboards/${enc(name)}/assets`),
  /** Uploads an image for a dashboard's pages to show; the same image again is the one it has. */
  uploadAsset: (name: string, file: File) =>
    request<AssetInfo>('POST', `/api/dashboards/${enc(name)}/assets?name=${enc(file.name)}`, file, { headers: { 'content-type': file.type || 'application/octet-stream' } }),
  removeAsset: (name: string, id: string) => request<{ removed: boolean }>('DELETE', `/api/dashboards/${enc(name)}/assets/${enc(id)}`),
  setFavourite: (name: string, on: boolean) => request<{ favourite: boolean }>(on ? 'PUT' : 'DELETE', `/api/dashboards/${encodeURIComponent(name)}/favourite`),
  /**
   * A dashboard; `open` when a person reads it (the reading view): it counts as a visit, in their recents and the team's usage.
   * `lang`: in that language when it has translations into it (an editor's draft only with `preview`).
   */
  dashboard: (name: string, version?: string, opts: { open?: boolean; lang?: Language | null; preview?: boolean } = {}) => {
    const query = new URLSearchParams({
      ...(version ? { version } : {}),
      ...(opts.open ? { open: '1' } : {}),
      ...(opts.lang ? { lang: opts.lang } : {}),
      ...(opts.preview ? { preview: '1' } : {}),
    }).toString();
    return request<Dashboard>('GET', `/api/dashboards/${encodeURIComponent(name)}${query ? `?${query}` : ''}`);
  },
  /** The texts of the latest draft and its translations. */
  dashboardTexts: (name: string) => request<DashboardTexts>('GET', `/api/dashboards/${encodeURIComponent(name)}/texts`),
  /** Translations set (an empty one taken out, null for a whole language), or the language the page is written in (null: the team's). */
  setDashboardTexts: (name: string, input: { language?: Language | null; texts?: Partial<Record<Language, Record<string, string> | null>>; base_version?: number }) =>
    request<TextsSaved>('PUT', `/api/dashboards/${encodeURIComponent(name)}/texts`, input),
  /** The latest draft's texts put in a language by the assistant: those missing, or all. */
  translateDashboard: (name: string, language: Language, opts: { all?: boolean; base_version?: number } = {}) =>
    request<TextsTranslated>('POST', `/api/dashboards/${encodeURIComponent(name)}/texts/translate`, { language, ...opts }),
  /** The threads of comments on a dashboard's blocks, and the people a comment may mention; older: the newest threads are listed, and older ones are left out. */
  comments: (name: string) =>
    request<CommentList>('GET', `/api/dashboards/${encodeURIComponent(name)}/comments`),
  startComment: (name: string, block: string, input: CommentInput) =>
    request<{ thread: CommentThread }>('POST', `/api/dashboards/${encodeURIComponent(name)}/comments`, { block, ...input }),
  replyComment: (name: string, thread: string, input: CommentInput) =>
    request<{ thread: CommentThread }>('POST', `/api/dashboards/${encodeURIComponent(name)}/comments/${encodeURIComponent(thread)}/replies`, input),
  editComment: (name: string, comment: string, input: CommentInput) =>
    request<{ thread: CommentThread }>('PATCH', `/api/dashboards/${encodeURIComponent(name)}/comments/${encodeURIComponent(comment)}`, input),
  deleteComment: (name: string, comment: string) => request<{ thread: CommentThread | null }>('DELETE', `/api/dashboards/${encodeURIComponent(name)}/comments/${encodeURIComponent(comment)}`),
  resolveComment: (name: string, thread: string, resolved: boolean) =>
    request<{ thread: CommentThread }>('PUT', `/api/dashboards/${encodeURIComponent(name)}/comments/${encodeURIComponent(thread)}/resolved`, { resolved }),
  data: (name: string, params: URLSearchParams, signal?: AbortSignal) =>
    request<DashboardData>('GET', `/api/dashboards/${encodeURIComponent(name)}/data?${params.toString()}`, undefined, { signal }),
  /** Changes a row of a table the page lets people change (its "edits"), or adds it; version is the one on screen. */
  changeData: (name: string, edit: string, version: string, key: Record<string, unknown>, values: Record<string, unknown>) =>
    request<DataEdited>('POST', `/api/dashboards/${encodeURIComponent(name)}/edits/${encodeURIComponent(edit)}`, { version, key, values }),
  /** A change made by touching the draft; base is the draft version it was made on. */
  edit: (name: string, edit: TouchEdit, base: number, copyLabel: string, force = false) =>
    request<{ version: number }>('POST', `/api/dashboards/${encodeURIComponent(name)}/edit`, { edit, base_version: base, copy_label: copyLabel, ...(force ? { force: true } : {}) }),
  /** This window has the draft open (every few seconds): the newest draft, and who else has it open. */
  presence: (name: string, input: { client: string; editing: boolean; block?: string | null }) =>
    request<DraftPresence>('POST', `/api/dashboards/${encodeURIComponent(name)}/presence`, input),
  /** This window closed the draft (sent even as the page goes away). */
  leaveDraft: (name: string, client: string) =>
    request<unknown>('POST', `/api/dashboards/${encodeURIComponent(name)}/presence`, { client, editing: false, gone: true }, { keepalive: true }),
  /** The design systems the team's dashboards can be drawn with, and the team's default. */
  designSystems: () => request<DesignChoices>('GET', '/api/design-systems'),
  /** The components the team's dashboards can use, with their attributes: the controls to set them by hand. */
  components: () => request<{ components: ComponentSpec[] }>('GET', '/api/components'),
  /** The same, each with its example and the sample data it reads: what the studio's library draws. */
  componentExamples: () => request<{ components: ComponentExample[] }>('GET', '/api/components?examples=1'),
  /** Where the team's data comes from: its connections and datasets, for everyone in the team. */
  teamData: () => request<TeamData>('GET', '/api/data'),
  /** Saves an earlier version as the new draft (undo and redo). */
  revert: (name: string, version: number, base: number) =>
    request<{ version: number }>('POST', `/api/dashboards/${encodeURIComponent(name)}/revert`, { version, base_version: base }),
  versions: (name: string, before?: number) =>
    request<DashboardVersions>('GET', `/api/dashboards/${encodeURIComponent(name)}/versions${before ? `?before=${before}` : ''}`),
  /** What changes from one version to another: from the published one and to the draft when left out. */
  compareVersions: (name: string, from?: number, to?: number) => {
    const q = new URLSearchParams();
    if (from) q.set('from', String(from));
    if (to) q.set('to', String(to));
    return request<DashboardComparison>('GET', `/api/dashboards/${encodeURIComponent(name)}/compare${q.size ? `?${q.toString()}` : ''}`);
  },
  source: (name: string, source: string, version: 'draft' | 'published' | number) =>
    request<SourceInfo>('GET', `/api/dashboards/${encodeURIComponent(name)}/sources/${encodeURIComponent(source)}?version=${version}`),
  areas: () => request<{ areas: { id: string; name: string }[] }>('GET', '/api/areas'),
  /**
   * A page made outside the platform: its files (base64) or a zip, as a new
   * draft dashboard, or a new draft of the page named.
   */
  uploadPage: (input: { name?: string; files?: { path: string; data: string }[]; zip?: string; base_version?: number }) =>
    request<PageSaved>('POST', '/api/pages', input),
  /** A team lead allows a page's files: it may reach the sites it names and open links. */
  allowPage: (name: string, bundle: string) => request<{ allowed: true; sites: string[] }>('POST', `/api/dashboards/${encodeURIComponent(name)}/page/allow`, { bundle }),
  /** A private copy for the caller; the name is chosen by the platform unless given. */
  duplicate: (name: string, copyLabel: string) =>
    request<{ name: string; title: string; version: number }>('POST', `/api/dashboards/${encodeURIComponent(name)}/duplicate`, { copy_label: copyLabel }),
  moveDashboard: (name: string, area: string | null) => request<{ name: string }>('PUT', `/api/dashboards/${encodeURIComponent(name)}/area`, { area }),
  archive: (name: string) => request<{ name: string }>('POST', `/api/dashboards/${encodeURIComponent(name)}/archive`, {}),
  restore: (name: string) => request<{ name: string }>('POST', `/api/dashboards/${encodeURIComponent(name)}/restore`, {}),
  /** The template gallery: the team's templates, those other teams share with it and those plugins offer. */
  templates: () => request<{ team: TeamTemplate[]; shared: SharedTemplate[]; plugins: PluginTemplate[] }>('GET', '/api/templates'),
  /** A plugin's template tried on its sample data: its tables, datasets and a draft of its dashboard, to open. */
  tryTemplate: (plugin: string, id: string) => request<TemplateTried>('POST', `/api/templates/plugins/${encodeURIComponent(plugin)}/${encodeURIComponent(id)}/try`, {}),
  /** Offers a published dashboard as a template of the team, with what it is good for; null stops offering it. */
  setTemplate: (name: string, note: string | null) =>
    note === null
      ? request<{ name: string; note: null }>('DELETE', `/api/dashboards/${encodeURIComponent(name)}/template`)
      : request<{ name: string; note: string }>('PUT', `/api/dashboards/${encodeURIComponent(name)}/template`, { note }),
  /** Deletes an archived dashboard and its versions for good. */
  deleteDashboard: (name: string) => request<{ name: string }>('DELETE', `/api/dashboards/${encodeURIComponent(name)}`),
  /** Publishes the draft the person reviewed: version is its number, so a draft that moved since is refused (dashboard.stale). */
  publish: (name: string, visibility: Visibility, version: number) =>
    request<Published>('POST', `/api/dashboards/${encodeURIComponent(name)}/publish`, { visibility, version }),
  /** How often it was opened in the last 30 or 90 days, and by how many: for those who may change it. */
  usage: (name: string, days: 30 | 90) => request<DashboardVisits>('GET', `/api/dashboards/${encodeURIComponent(name)}/usage?days=${days}`),
  access: (name: string) => request<DashboardAccess>('GET', `/api/dashboards/${encodeURIComponent(name)}/access`),
  setAccess: (
    name: string,
    input: {
      edit_policy?: 'role' | 'listed';
      grants?: { email: string; can_edit: boolean }[];
      /** The access as it was read: refused (dashboard.access_stale) when someone changed it since. */
      before?: { edit_policy: 'role' | 'listed'; grants: { email: string; can_edit: boolean }[] };
    },
  ) =>
    request<DashboardAccess>('PUT', `/api/dashboards/${encodeURIComponent(name)}/access`, input),
  schedules: (name: string) => request<DashboardSchedules>('GET', `/api/dashboards/${encodeURIComponent(name)}/schedules`),
  createSchedule: (name: string, input: ScheduleInput) => request<Schedule>('POST', `/api/dashboards/${encodeURIComponent(name)}/schedules`, input),
  updateSchedule: (id: string, input: Partial<ScheduleInput> & { paused?: boolean }) => request<Schedule>('PUT', `/api/schedules/${encodeURIComponent(id)}`, input),
  deleteSchedule: (id: string) => request<{ ok: true }>('DELETE', `/api/schedules/${encodeURIComponent(id)}`),
  /** "Send it to me": the person's own deliveries of a dashboard, and making one, read as them. */
  personalDeliveries: (name: string) => request<PersonalDeliveries>('GET', `/api/dashboards/${encodeURIComponent(name)}/subscriptions`),
  sendToMe: (name: string, input: { frequency: Frequency; weekday?: number; month_day?: number; hour: number; view?: string; attach_pdf?: boolean }) =>
    request<Schedule>('POST', `/api/dashboards/${encodeURIComponent(name)}/subscriptions`, input),
  /** Every delivery the person sends to themselves, of the team's dashboards. */
  myDeliveries: () => request<{ deliveries: PersonalDelivery[] }>('GET', '/api/me/subscriptions'),
  /** Sends a delivery now to the person asking only; pdf_failed: the test went without the PDF, which could not be made. */
  testSchedule: (id: string) => request<DeliveryTest>('POST', `/api/schedules/${encodeURIComponent(id)}/test`),
  /** While an alert is set: the columns of the sources it may read (null: could not be read), and its condition checked now. */
  checkAlert: (name: string, input: { filters: Record<string, string | string[]>; sources: string[]; condition: AlertCondition | null }, signal?: AbortSignal) =>
    request<AlertCheckResult>('POST', `/api/dashboards/${encodeURIComponent(name)}/schedules/check`, input, { signal }),
  /** The person's tokens in the active team, and the most days a new one may last when the organization limits it. */
  tokens: () => request<PersonalTokens>('GET', '/api/tokens'),
  /**
   * A personal token that lasts expiresDays (30, 90 or 365), or until revoked (0): for the assistant (mcp), or for
   * scripts and spreadsheets (api). readOnly: an assistant's token offered only the tools that read.
   */
  createToken: (name: string, expiresDays: number, scope: 'mcp' | 'api' = 'mcp', readOnly = false) =>
    request<CreatedToken>('POST', '/api/tokens', {
      name,
      expires_days: expiresDays,
      scope,
      ...(readOnly ? { read_only: true } : {}),
    }),
  revokeToken: (prefix: string) => request<{ ok: true }>('DELETE', `/api/tokens/${encodeURIComponent(prefix)}`),
};
