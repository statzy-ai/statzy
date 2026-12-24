/** Administration of the installation, organizations and teams. */
import type { AiRole, ServerKind } from '../../../src/shared/ai';
import type { GuideSuggestion } from '../../../src/shared/api/memory';
import type { DesignTokens } from '../../../src/shared/design';

import { type SessionLimits } from './account';
import { enc, filePath, request, teamPath } from './client';
import { type OwnComponentDetail } from './dashboards';
import { type DesignSuggestion, type DesignSystem } from './design';
import { type PendingPage } from './sharing';
import type { InvitationSent, Role, Retention } from '../../../src/shared/api/access';
import type {
  AgentToken,
  AiProvider,
  AiSettings,
  AiSpending,
  AppCall,
  AppCreated,
  ClaudeModelNames,
  AppInput,
  AppToolChanges,
  AppToolClass,
  AppToolStatus,
  AuditFilters,
  AuditPage,
  AuditSinkSet,
  AuditSinkStatus,
  ChannelEvent,
  ChannelKind,
  ChannelSaved,
  ConnectionInput,
  ConnectionReach,
  CreatedServiceToken,
  DatasetExtract,
  DatasetRuns,
  EvalStarted,
  ExtractMode,
  GoogleAccountView,
  GuideFile,
  GuideFileBody,
  GuideImport,
  GuideSaved,
  GuideSearch,
  InstallationAdmin,
  MonthlyChecks,
  OrganizationAdmin,
  OrganizationAi,
  OrgDomain,
  PeoplePage,
  PluginInstalled,
  PluginsAdmin,
  ResetLink,
  RunAsChanged,
  ScimToken,
  ServiceAccount,
  SsoInput,
  SsoSettings,
  TeamAdmin,
  TeamApp,
  TeamChannel,
  TeamCreated,
  TeamDatasetDetail,
  TeamEvals,
  TeamGuide,
  TeamRegion,
  TeamScheduled,
} from '../../../src/shared/api/admin';
import type { Readership } from '../../../src/shared/api/readership';
import type { PluginGuide } from '../../../src/shared/api/templates';
export type { DashboardReadership, Readership } from '../../../src/shared/api/readership';
export type { PluginGuide } from '../../../src/shared/api/templates';
export type { PluginConnectionKind } from '../../../src/shared/api/session';
export type {
  AgentToken,
  AiModelView,
  AiProvider,
  AiProviderView,
  AiSettings,
  AiSpending,
  AppCall,
  AppCreated,
  ClaudeModelNames,
  AppInput,
  AppSignIn,
  AppTool,
  AppToolChanges,
  AppToolClass,
  AppToolStatus,
  AreaConnectionAccess,
  AuditEntry,
  AuditFilters,
  AuditPage,
  AuditSinkSet,
  AuditSinkStatus,
  ChannelEvent,
  ChannelKind,
  ChannelSaved,
  ConnectionHealth,
  ConnectionInput,
  ConnectionReach,
  CreatedServiceToken,
  DatabaseAgent,
  DatasetExtract,
  DatasetRuns,
  EvalStarted,
  ExtractMode,
  GuideFile,
  GuideFileBody,
  GuideImport,
  GuideSaved,
  GuideSearch,
  InstallationAdmin,
  InstallationPerson,
  Invitation,
  MonthlyChecks,
  OrganizationAdmin,
  OrganizationAi,
  OrgDomain,
  PeoplePage,
  PluginAdds,
  PluginInstalled,
  PluginsAdmin,
  PluginTheme,
  ResetLink,
  RunAsChanged,
  RunsAs,
  ScheduledRun,
  ScimStatus,
  ScimToken,
  ServiceAccount,
  ServiceToken,
  SsoInput,
  SsoSettings,
  TeamAdmin,
  TeamApp,
  TeamChannel,
  TeamCreated,
  TeamDataset,
  TeamDatasetDetail,
  TeamEvalRun,
  TeamEvals,
  TeamGuide,
  TeamGuideSummary,
  TeamRegion,
  TeamScheduled,
} from '../../../src/shared/api/admin';
export { CHANNEL_EVENTS } from '../../../src/shared/api/admin';
export type { InvitationSent, InvitationView, Role, SsoProtocol, SsoRule, ServiceProvider, Retention } from '../../../src/shared/api/access';

/** The query of a reading of the log: its page and its filters. */
export function auditQuery(before?: number, filters: AuditFilters = {}): string {
  const q = new URLSearchParams();
  if (before) q.set('before', String(before));
  for (const [k, v] of Object.entries(filters)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `?${s}` : '';
}

export const admin = {
  installation: () => request<InstallationAdmin>('GET', '/api/admin/installation'),
  /** The installation's people by name, a page at a time; q finds a name or an email, `next` asks for the page after. */
  people: (opts: { q?: string; after?: string } = {}, signal?: AbortSignal) => {
    const qs = Object.entries(opts)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => `${k}=${enc(String(v))}`)
      .join('&');
    return request<PeoplePage>('GET', `/api/admin/people${qs ? `?${qs}` : ''}`, undefined, signal ? { signal } : undefined);
  },
  plugins: () => request<PluginsAdmin>('GET', '/api/admin/plugins'),
  installPlugin: (name: string, upgrade = false) =>
    request<PluginInstalled>('POST', '/api/admin/plugins/install', { name, upgrade }),
  removePlugin: (name: string) => request<{ ok: true }>('DELETE', `/api/admin/plugins/${enc(name)}`),
  createOrganization: (name: string, id?: string) => request<{ id: string; name: string }>('POST', '/api/admin/organizations', { name, id }),
  resetLink: (email: string) => request<ResetLink>('POST', '/api/admin/people/reset-link', { email }),

  organization: (org: string) => request<OrganizationAdmin>('GET', `/api/admin/orgs/${enc(org)}`),
  createTeam: (org: string, name: string, id?: string) =>
    request<TeamCreated>('POST', `/api/admin/orgs/${enc(org)}/teams`, { name, id }),
  renameTeam: (org: string, team: string, change: { name?: string; id?: string }) =>
    request<TeamCreated>('PATCH', `/api/admin/orgs/${enc(org)}/teams/${enc(team)}`, change),
  inviteAdmin: (org: string, email: string) => request<InvitationSent>('POST', `/api/admin/orgs/${enc(org)}/invitations`, { email }),
  renewAdminInvitation: (org: string, id: string) => request<InvitationSent>('POST', `/api/admin/orgs/${enc(org)}/invitations/${enc(id)}/renew`, {}),
  withdrawAdminInvitation: (org: string, id: string) => request<{ ok: true }>('DELETE', `/api/admin/orgs/${enc(org)}/invitations/${enc(id)}`),
  removeAdmin: (org: string, email: string) => request<{ ok: true }>('DELETE', `/api/admin/orgs/${enc(org)}/admins/${enc(email)}`),

  team: (team: string) => request<TeamAdmin>('GET', teamPath(team)),
  invite: (team: string, email: string, role: Role) => request<InvitationSent>('POST', `${teamPath(team)}/invitations`, { email, role }),
  renewInvitation: (team: string, id: string) => request<InvitationSent>('POST', `${teamPath(team)}/invitations/${enc(id)}/renew`, {}),
  withdrawInvitation: (team: string, id: string) => request<{ ok: true }>('DELETE', `${teamPath(team)}/invitations/${enc(id)}`),
  setRole: (team: string, email: string, role: Role) => request<{ ok: true }>('PATCH', `${teamPath(team)}/members/${enc(email)}`, { role }),
  removeMember: (team: string, email: string) => request<{ ok: true }>('DELETE', `${teamPath(team)}/members/${enc(email)}`),
  createArea: (team: string, name: string) => request<{ id: string; name: string }>('POST', `${teamPath(team)}/areas`, { name }),
  renameArea: (team: string, area: string, name: string) => request<{ ok: true }>('PATCH', `${teamPath(team)}/areas/${enc(area)}`, { name }),
  deleteArea: (team: string, area: string) => request<{ ok: true }>('DELETE', `${teamPath(team)}/areas/${enc(area)}`),
  addToArea: (team: string, area: string, email: string) => request<{ ok: true }>('PUT', `${teamPath(team)}/areas/${enc(area)}/members/${enc(email)}`),
  removeFromArea: (team: string, area: string, email: string) =>
    request<{ ok: true }>('DELETE', `${teamPath(team)}/areas/${enc(area)}/members/${enc(email)}`),
  checkConnection: (team: string, input: ConnectionInput) => request<ConnectionReach>('POST', `${teamPath(team)}/connections/check`, input),
  createConnection: (team: string, input: ConnectionInput) => request<{ ok: true; extra: string[] }>('POST', `${teamPath(team)}/connections`, input),
  updateConnection: (team: string, name: string, input: ConnectionInput) =>
    request<{ ok: true; extra: string[] }>('PATCH', `${teamPath(team)}/connections/${enc(name)}`, input),
  testConnection: (team: string, name: string) =>
    request<{ ok: true; missing: string[]; extra: string[] }>('POST', `${teamPath(team)}/connections/${enc(name)}/test`, {}),
  deleteConnection: (team: string, name: string) => request<{ ok: true }>('DELETE', `${teamPath(team)}/connections/${enc(name)}`),
  /** A database agent of the team, and its token: shown once. */
  createAgent: (team: string, name: string) => request<AgentToken>('POST', `${teamPath(team)}/agents`, { name }),
  rotateAgentToken: (team: string, name: string) => request<AgentToken>('POST', `${teamPath(team)}/agents/${enc(name)}/token`, {}),
  deleteAgent: (team: string, name: string) => request<{ ok: true }>('DELETE', `${teamPath(team)}/agents/${enc(name)}`),
  /** The team's applications (MCP servers), their tools and the latest calls. */
  apps: (team: string) => request<{ apps: TeamApp[]; calls: AppCall[] }>('GET', `${teamPath(team)}/apps`),
  createApp: (team: string, input: AppInput) => request<AppCreated>('POST', `${teamPath(team)}/apps`, input),
  updateApp: (team: string, name: string, input: AppInput) => request<{ ok: true } & AppToolChanges>('PATCH', `${teamPath(team)}/apps/${enc(name)}`, input),
  deleteApp: (team: string, name: string) => request<{ ok: true }>('DELETE', `${teamPath(team)}/apps/${enc(name)}`),
  refreshApp: (team: string, name: string) => request<{ ok: true } & AppToolChanges>('POST', `${teamPath(team)}/apps/${enc(name)}/refresh`, {}),
  /** A lead's decision about a tool, for the version it has now, and its limits. */
  classifyTool: (team: string, app: string, tool: string, body: { class: AppToolClass; max_per_turn?: number; max_per_day?: number; hash?: string }) =>
    request<{ ok: true; status: AppToolStatus }>('PUT', `${teamPath(team)}/apps/${enc(app)}/tools/${enc(tool)}`, body),
  /** The same decision about several tools at once. */
  classifyTools: (team: string, app: string, tools: string[], cls: AppToolClass, hashes?: Record<string, string>) =>
    request<{ ok: true; decided: number }>('PUT', `${teamPath(team)}/apps/${enc(app)}/tools`, { tools, class: cls, ...(hashes ? { hashes } : {}) }),
  /** An area queries the connection as a database user of its own (tried first), or not at all. */
  setAreaAccess: (team: string, conn: string, area: string, body: { access: 'own'; username: string; password: string } | { access: 'none' }) =>
    request<{ access: 'own' | 'none'; missing: string[] }>('PUT', `${teamPath(team)}/connections/${enc(conn)}/access/${enc(area)}`, body),
  /** The area queries the connection with the team's database user again. */
  clearAreaAccess: (team: string, conn: string, area: string) => request<{ ok: true }>('DELETE', `${teamPath(team)}/connections/${enc(conn)}/access/${enc(area)}`),
  setShareLinks: (org: string, enabled: boolean) => request<{ enabled: boolean }>('PUT', `/api/admin/orgs/${enc(org)}/share-links`, { enabled }),
  setChannelsAllowed: (org: string, allowed: boolean) => request<{ allowed: boolean }>('PUT', `/api/admin/orgs/${enc(org)}/channels`, { allowed }),
  /** The team's channels outside the platform, and whether its organization allows them. */
  channels: (team: string) => request<{ allowed: boolean; channels: TeamChannel[] }>('GET', `${teamPath(team)}/channels`),
  createChannel: (team: string, input: { name: string; kind: ChannelKind; url: string; events?: ChannelEvent[] }) =>
    request<ChannelSaved>('POST', `${teamPath(team)}/channels`, input),
  /** A new name, address, signing key or events, keeping the channel; a new key comes back this once. */
  updateChannel: (team: string, id: string, input: { name?: string; url?: string; new_key?: boolean; events?: ChannelEvent[] }) =>
    request<ChannelSaved>('PUT', `${teamPath(team)}/channels/${enc(id)}`, input),
  deleteChannel: (team: string, id: string) => request<{ id: string }>('DELETE', `${teamPath(team)}/channels/${enc(id)}`),
  testChannel: (team: string, id: string) => request<{ ok: boolean; error?: string | null }>('POST', `${teamPath(team)}/channels/${enc(id)}/test`, {}),
  /** The team's service accounts, and the most days a new token may last when its organization limits it. */
  serviceAccounts: (team: string) => request<{ accounts: ServiceAccount[]; max_days: number | null }>('GET', `${teamPath(team)}/service-accounts`),
  createServiceAccount: (team: string, input: { name: string; role: ServiceAccount['role']; areas: string[] }) =>
    request<ServiceAccount>('POST', `${teamPath(team)}/service-accounts`, input),
  updateServiceAccount: (team: string, id: string, input: { name?: string; role?: ServiceAccount['role']; areas?: string[] }) =>
    request<ServiceAccount>('PATCH', `${teamPath(team)}/service-accounts/${enc(id)}`, input),
  deleteServiceAccount: (team: string, id: string) => request<{ name: string }>('DELETE', `${teamPath(team)}/service-accounts/${enc(id)}`),
  /** A token for a service account, shown once. */
  createServiceToken: (team: string, id: string, input: { name: string; expires_days: number; scope: 'mcp' | 'api'; read_only: boolean }) =>
    request<CreatedServiceToken>(
      'POST',
      `${teamPath(team)}/service-accounts/${enc(id)}/tokens`,
      input,
    ),
  revokeServiceToken: (team: string, id: string, prefix: string) => request<{ ok: true }>('DELETE', `${teamPath(team)}/service-accounts/${enc(id)}/tokens/${enc(prefix)}`),
  /** The team's Google service account for private sheets: its email, never its key. */
  googleAccount: (team: string) => request<{ account: GoogleAccountView | null }>('GET', `${teamPath(team)}/google`),
  /** Google's JSON key file, whole: kept only once Google gives a token for it. */
  setGoogleAccount: (team: string, key: string) => request<{ account: GoogleAccountView }>('PUT', `${teamPath(team)}/google`, { key }),
  removeGoogleAccount: (team: string) => request<{ account: null }>('DELETE', `${teamPath(team)}/google`),
  setTwoFactorRequired: (org: string, required: boolean) => request<{ required: boolean }>('PUT', `/api/admin/orgs/${enc(org)}/two-factor`, { required }),
  setRetention: (org: string, retention: Partial<Retention>) => request<Retention>('PUT', `/api/admin/orgs/${enc(org)}/retention`, retention),
  /** Changes either limit; a token limit shortens the tokens that last longer (how many it shortened comes back). */
  setSessionLimits: (org: string, limits: Partial<SessionLimits>) =>
    request<SessionLimits & { tokens_shortened: number }>('PUT', `/api/admin/orgs/${enc(org)}/sessions`, limits),
  /** Takes two-step sign-in off a member who lost their phone and recovery codes (organization admins). */
  resetTwoFactor: (team: string, email: string) => request<{ ok: true }>('DELETE', `${teamPath(team)}/members/${enc(email)}/two-factor`),
  /** Domains as typed (separated by commas or spaces); the answer has them as saved. */
  setDeliveryDomains: (org: string, domains: string) => request<{ domains: string[] }>('PUT', `/api/admin/orgs/${enc(org)}/delivery-domains`, { domains }),
  setNetworks: (org: string, networks: string) => request<{ networks: string[] }>('PUT', `/api/admin/orgs/${enc(org)}/networks`, { networks }),
  /** A new design system of the organization (no id) or a change to one; the answer has it as saved. */
  saveDesignSystem: (org: string, id: string | null, input: { name: string; tokens: DesignTokens }) =>
    id === null
      ? request<DesignSystem>('POST', `/api/admin/orgs/${enc(org)}/design-systems`, input)
      : request<DesignSystem>('PUT', `/api/admin/orgs/${enc(org)}/design-systems/${enc(id)}`, input),
  deleteDesignSystem: (org: string, id: string) => request<{ ok: true }>('DELETE', `/api/admin/orgs/${enc(org)}/design-systems/${enc(id)}`),
  /** A design system's logo: the file itself is the body. */
  setDesignLogo: (org: string, id: string, file: File) =>
    request<DesignSystem>('PUT', `/api/admin/orgs/${enc(org)}/design-systems/${enc(id)}/logo`, file, { headers: { 'content-type': file.type || 'application/octet-stream' } }),
  removeDesignLogo: (org: string, id: string) => request<DesignSystem>('DELETE', `/api/admin/orgs/${enc(org)}/design-systems/${enc(id)}/logo`),
  /** Where the admins' page shows a design system's logo; `v` makes a changed one load again. */
  designLogoUrl: (org: string, id: string, v: string) => `/api/admin/orgs/${enc(org)}/design-systems/${enc(id)}/logo?v=${enc(v)}`,
  /** The style of a picture (a report, a page) as design tokens, for an admin to review: nothing is saved. */
  designFromImage: (org: string, file: File, language: string) =>
    request<DesignSuggestion>('POST', `/api/admin/orgs/${enc(org)}/design-systems/from-image?language=${enc(language)}`, file, {
      headers: { 'content-type': file.type || 'application/octet-stream' },
    }),
  ownComponent: (team: string, tag: string) => request<OwnComponentDetail>('GET', `${teamPath(team)}/components/${enc(tag)}`),
  /** A lead approves or rejects the version waiting for review. */
  reviewComponent: (team: string, tag: string, version: number, decision: 'approve' | 'reject', note: string) =>
    request<OwnComponentDetail>('POST', `${teamPath(team)}/components/${enc(tag)}/${version}/review`, { decision, note }),
  deleteComponent: (team: string, tag: string) => request<{ ok: true }>('DELETE', `${teamPath(team)}/components/${enc(tag)}`),
  /** Pages made outside the platform waiting for a lead: their files, at a folder they can be opened from. */
  pendingPages: (team: string) => request<{ pages: PendingPage[] }>('GET', `${teamPath(team)}/pages`),
  allowPendingPage: (team: string, bundle: string) => request<{ allowed: true; sites: string[] }>('POST', `${teamPath(team)}/pages/${enc(bundle)}/allow`, {}),
  addDomain: (org: string, domain: string) => request<OrgDomain>('POST', `/api/admin/orgs/${enc(org)}/domains`, { domain }),
  verifyDomain: (org: string, domain: string, byHand = false) =>
    request<OrgDomain>('POST', `/api/admin/orgs/${enc(org)}/domains/${enc(domain)}/verify`, byHand ? { by_hand: true } : {}),
  removeDomain: (org: string, domain: string) => request<{ ok: true }>('DELETE', `/api/admin/orgs/${enc(org)}/domains/${enc(domain)}`),
  /** Saves the organization's single sign-on, once the server checked that its provider answers. */
  saveSso: (org: string, input: SsoInput) => request<SsoSettings>('PUT', `/api/admin/orgs/${enc(org)}/sso`, input),
  removeSso: (org: string) => request<{ ok: true }>('DELETE', `/api/admin/orgs/${enc(org)}/sso`),
  /** A new token for the organization's directory, replacing the one it had: shown once. */
  createScimToken: (org: string) => request<ScimToken>('POST', `/api/admin/orgs/${enc(org)}/scim-token`, {}),
  removeScimToken: (org: string) => request<{ ok: true }>('DELETE', `/api/admin/orgs/${enc(org)}/scim-token`),
  /** The design system the team's dashboards use unless they pick another; null: the platform's look. */
  setTeamDesignSystem: (team: string, design: string | null) => request<{ design: string | null }>('PUT', `${teamPath(team)}/design-system`, { design }),
  /** Deletes or renames a dataset no dashboard uses. */
  deleteDataset: (team: string, name: string) => request<{ ok: true }>('DELETE', `${teamPath(team)}/datasets/${enc(name)}`),
  renameDataset: (team: string, name: string, next: string) => request<{ ok: true }>('PATCH', `${teamPath(team)}/datasets/${enc(name)}`, { name: next }),
  /** Where the team works: currency, time zone and number and date format; empty fields take the installation's. */
  setTeamRegion: (team: string, region: TeamRegion) => request<TeamRegion>('PUT', `${teamPath(team)}/region`, region),
  setPlugin: (team: string, plugin: string, enabled: boolean) =>
    request<{ ok: true }>(enabled ? 'PUT' : 'DELETE', `${teamPath(team)}/plugins/${enc(plugin)}`),
  dataset: (team: string, name: string) => request<TeamDatasetDetail>('GET', `${teamPath(team)}/datasets/${enc(name)}`),
  datasetRuns: (team: string, name: string) => request<DatasetRuns>('GET', `${teamPath(team)}/datasets/${enc(name)}/runs`),
  /** Datasets saved on a schedule into tables of imported files. */
  extracts: (team: string) => request<{ extracts: DatasetExtract[] }>('GET', `${teamPath(team)}/extracts`),
  /** Everything the team has scheduled, for its leads. */
  scheduled: (team: string) => request<TeamScheduled>('GET', `${teamPath(team)}/scheduled`),
  /** Who reads what in the team, over the last 30 or 90 days. */
  readership: (team: string, days: 30 | 90) => request<Readership>('GET', `${teamPath(team)}/usage?days=${days}`),
  /** Archives a dashboard of that team, whichever team the session has open. */
  archiveDashboard: (team: string, name: string) => request<{ name: string }>('POST', `${teamPath(team)}/dashboards/${enc(name)}/archive`, {}),
  setReaderNames: (org: string, on: boolean) => request<{ on: boolean }>('PUT', `/api/admin/orgs/${enc(org)}/usage-names`, { on }),
  pauseScheduled: (team: string, kind: 'deliveries' | 'investigations', id: string, paused: boolean) =>
    request<{ id: string; paused: boolean }>('PATCH', `${teamPath(team)}/scheduled/${kind}/${enc(id)}`, { paused }),
  deleteScheduled: (team: string, kind: 'deliveries' | 'investigations', id: string) => request<{ id: string }>('DELETE', `${teamPath(team)}/scheduled/${kind}/${enc(id)}`),
  /** Hands scheduled work over: to its author again, to the lead, or to one of the team's service accounts (its id). */
  setRunAs: (team: string, kind: 'deliveries' | 'investigations' | 'extracts', id: string, runAs: 'author' | 'me' | string) =>
    request<RunAsChanged>('PUT', `${teamPath(team)}/scheduled/${kind}/${enc(id)}/run-as`, { run_as: runAs }),
  createExtract: (
    team: string,
    input: {
      dataset: string;
      table: string;
      mode: ExtractMode;
      every_minutes: number;
      keep_days?: number;
      incremental?: { column: string; param: string; start_from: string; keys?: string[]; overlap_minutes?: number };
    },
  ) => request<{ extract: DatasetExtract }>('POST', `${teamPath(team)}/extracts`, input),
  /** read_from (an incremental extract): the rows from that value on leave its table, and its next run, at once, reads them again. */
  updateExtract: (team: string, id: string, input: { every_minutes?: number; keep_days?: number; paused?: boolean; read_from?: string }) =>
    request<{ extract: DatasetExtract }>('PATCH', `${teamPath(team)}/extracts/${enc(id)}`, input),
  deleteExtract: (team: string, id: string) => request<{ ok: true }>('DELETE', `${teamPath(team)}/extracts/${enc(id)}`),
  /** Runs it now; its next run is a whole interval later. */
  runExtract: (team: string, id: string) => request<{ extract: DatasetExtract }>('POST', `${teamPath(team)}/extracts/${enc(id)}/run`, {}),
  certifyDataset: (team: string, name: string, on: boolean) =>
    request<{ ok: true }>(on ? 'PUT' : 'DELETE', `${teamPath(team)}/datasets/${enc(name)}/certified`),
  /** How long dashboards are served a dataset's results before its query runs again; null is the default. */
  setDatasetCache: (team: string, name: string, seconds: number | null) =>
    request<{ seconds: number | null }>('PUT', `${teamPath(team)}/datasets/${enc(name)}/cache`, { seconds }),
  guide: (team: string, name: string) => request<TeamGuide>('GET', `${teamPath(team)}/guides/${enc(name)}`),
  createGuide: (team: string, guide: { name: string; description: string; body: string }) =>
    request<GuideSaved>('POST', `${teamPath(team)}/guides`, guide),
  updateGuide: (team: string, name: string, guide: { name: string; description: string; body: string }) =>
    request<GuideSaved>('PUT', `${teamPath(team)}/guides/${enc(name)}`, guide),
  deleteGuide: (team: string, name: string) => request<{ ok: true }>('DELETE', `${teamPath(team)}/guides/${enc(name)}`),
  /** Imports a skill folder; replace swaps a guide of the same name for it. */
  importGuide: (team: string, files: { path: string; text: string }[], replace: boolean) =>
    request<GuideImport>('POST', `${teamPath(team)}/guides/import`, { files, replace }),
  /** The guides plugins offer (template packs), and whether the team has each already. */
  pluginGuides: (team: string) => request<{ guides: PluginGuide[] }>('GET', `${teamPath(team)}/plugin-guides`),
  /** Adds a plugin's guide to the team's guides. */
  addPluginGuide: (team: string, plugin: string, folder: string) => request<GuideImport>('POST', `${teamPath(team)}/plugin-guides`, { plugin, folder }),
  /** A guide's files, and the paths removed from it that its next import leaves out. */
  guideFiles: (team: string, name: string) => request<{ files: GuideFile[]; removed: string[] }>('GET', `${teamPath(team)}/guides/${enc(name)}/files`),
  /** Lets the files removed from a guide come back with its next import. */
  allowRemovedFiles: (team: string, name: string) => request<{ allowed: number }>('DELETE', `${teamPath(team)}/guides/${enc(name)}/removed`),
  /** Where the guide downloads as its skill folder, zipped. */
  guideZipUrl: (team: string, name: string) => `${teamPath(team)}/guides/${enc(name)}/zip`,
  guideFile: (team: string, name: string, path: string) =>
    request<GuideFileBody>('GET', `${teamPath(team)}/guides/${enc(name)}/files/${filePath(path)}`),
  deleteGuideFile: (team: string, name: string, path: string) =>
    request<{ ok: true }>('DELETE', `${teamPath(team)}/guides/${enc(name)}/files/${filePath(path)}`),
  /** The lines of one guide (its instructions and files) that hold every word of q. */
  searchGuide: (team: string, name: string, q: string, signal?: AbortSignal) =>
    request<GuideSearch>('GET', `${teamPath(team)}/guides/${enc(name)}/search?q=${enc(q)}`, undefined, { signal }),
  organizationAudit: (org: string, before?: number, filters?: AuditFilters) => request<AuditPage>('GET', `/api/admin/orgs/${enc(org)}/audit${auditQuery(before, filters)}`),
  teamAudit: (team: string, before?: number, filters?: AuditFilters) => request<AuditPage>('GET', `${teamPath(team)}/audit${auditQuery(before, filters)}`),
  /** Where the log is downloaded as CSV, with the same filters. */
  organizationAuditCsv: (org: string, filters?: AuditFilters) => `/api/admin/orgs/${enc(org)}/audit.csv${auditQuery(undefined, filters)}`,
  teamAuditCsv: (team: string, filters?: AuditFilters) => `${teamPath(team)}/audit.csv${auditQuery(undefined, filters)}`,
  /** Where the organization sends its log as it grows, and how far the receiver got. */
  auditSink: (org: string) => request<{ sink: AuditSinkStatus | null }>('GET', `/api/admin/orgs/${enc(org)}/audit-sink`),
  setAuditSink: (org: string, url: string) => request<AuditSinkSet>('PUT', `/api/admin/orgs/${enc(org)}/audit-sink`, { url }),
  removeAuditSink: (org: string) => request<{ ok: true }>('DELETE', `/api/admin/orgs/${enc(org)}/audit-sink`),
  organizationAi: (org: string) => request<OrganizationAi>('GET', `/api/admin/orgs/${enc(org)}/ai`),
  saveOrganizationAi: (
    org: string,
    input: {
      api_key?: string;
      model?: string;
      team_monthly_limit_usd?: number;
      provider?: AiProvider;
      base_url?: string;
      price_input?: number | null;
      price_output?: number | null;
    },
  ) =>
    request<AiSettings>('PUT', `/api/admin/orgs/${enc(org)}/ai`, input),
  removeOrganizationAi: (org: string) => request<{ ok: true }>('DELETE', `/api/admin/orgs/${enc(org)}/ai`),
  setTeamAiLimit: (org: string, team: string, limit: number | null) =>
    request<{ ok: true }>('PUT', `/api/admin/orgs/${enc(org)}/teams/${enc(team)}/ai`, { limit_usd: limit }),
  teamEvals: (team: string) => request<TeamEvals>('GET', `${teamPath(team)}/evals`),
  setMonthlyChecks: (team: string, on: boolean) => request<{ monthly: MonthlyChecks }>('PUT', `${teamPath(team)}/evals/monthly`, { on }),
  /** Notes for the team's guides proposed in conversations: those waiting for a lead, and the last 90 days'. */
  guideSuggestions: (team: string) => request<{ pending: GuideSuggestion[]; recent: GuideSuggestion[] }>('GET', `${teamPath(team)}/guide-suggestions`),
  /** Adds a suggestion to a guide (as it is, or with text changed) or rejects it. */
  decideSuggestion: (team: string, id: string, input: { accept: boolean; guide?: string; text?: string }) =>
    request<{ suggestion: GuideSuggestion }>('POST', `${teamPath(team)}/guide-suggestions/${enc(id)}`, input),
  startEval: (team: string, input: { model_id: string; repeats: number; reason?: 'model' | 'guide'; delegation?: boolean }) => request<EvalStarted>('POST', `${teamPath(team)}/evals`, input),
  aiSpending: (org: string, month?: string) => request<AiSpending>('GET', `/api/admin/orgs/${enc(org)}/ai/usage${month ? `?month=${enc(month)}` : ''}`),
  addAiProvider: (org: string, input: { kind: AiProvider; name?: string; base_url?: string; api_key?: string; server?: ServerKind }) =>
    request<AiSettings & { id: string }>('POST', `/api/admin/orgs/${enc(org)}/ai/providers`, input),
  updateAiProvider: (org: string, id: string, input: { name?: string; base_url?: string; api_key?: string; server?: ServerKind }) =>
    request<AiSettings>('PATCH', `/api/admin/orgs/${enc(org)}/ai/providers/${enc(id)}`, input),
  /** The Claude models the provider's key may use now. */
  claudeModels: (org: string, id: string) => request<ClaudeModelNames>('GET', `/api/admin/orgs/${enc(org)}/ai/providers/${enc(id)}/claude-models`),
  removeAiProvider: (org: string, id: string) => request<AiSettings>('DELETE', `/api/admin/orgs/${enc(org)}/ai/providers/${enc(id)}`),
  addAiModel: (
    org: string,
    provider: string,
    input: { model: string; label?: string; price_input?: number | null; price_output?: number | null; offered?: boolean; max_output_tokens?: number | null },
  ) =>
    request<AiSettings & { id: string }>('POST', `/api/admin/orgs/${enc(org)}/ai/providers/${enc(provider)}/models`, input),
  updateAiModel: (
    org: string,
    id: string,
    input: { label?: string; price_input?: number | null; price_output?: number | null; offered?: boolean; max_output_tokens?: number | null },
  ) =>
    request<AiSettings>('PATCH', `/api/admin/orgs/${enc(org)}/ai/models/${enc(id)}`, input),
  /** Tests a model with a few tiny calls; what passed is kept with it. */
  testAiModel: (org: string, id: string) => request<AiSettings>('POST', `/api/admin/orgs/${enc(org)}/ai/models/${enc(id)}/test`),
  removeAiModel: (org: string, id: string) => request<AiSettings>('DELETE', `/api/admin/orgs/${enc(org)}/ai/models/${enc(id)}`),
  setAiRoles: (org: string, roles: Partial<Record<AiRole, string>>) => request<AiSettings>('PUT', `/api/admin/orgs/${enc(org)}/ai/roles`, { roles }),
  setAiDelegation: (org: string, on: boolean) => request<AiSettings>('PUT', `/api/admin/orgs/${enc(org)}/ai/delegation`, { on }),
  setTeamAiModels: (org: string, team: string, models: string[]) =>
    request<AiSettings>('PUT', `/api/admin/orgs/${enc(org)}/teams/${enc(team)}/ai/models`, { models }),
};
