/** Share links, embeds, pages made outside the platform, and dashboards shared with other teams. */

import { enc, getJson, request } from './client';
import { type DashboardData } from './dashboards';
import type { TeamShareMode } from '../../../src/shared/api/access';
export type { TeamShareMode } from '../../../src/shared/api/access';
import type { CreatedLink, DashboardTeams, ReceivedShare, SharedDashboard, ShareLink } from '../../../src/shared/api/share-links';
export type { CreatedLink, DashboardTeams, ReceivedShare, SharedDashboard, SharedDoc, ShareLink } from '../../../src/shared/api/share-links';
export type { OutsidePage, PageSaved, PendingPage } from '../../../src/shared/api/dashboards';

/** ?lang= for a page in the reader's language, when it has translations into it. */
const inLanguage = (lang: string | null | undefined) => (lang ? `?lang=${enc(lang)}` : '');

export const sharing = {
  links: (name: string) => request<{ enabled: boolean; links: ShareLink[]; url_base: string; embed_base: string }>('GET', `/api/dashboards/${enc(name)}/links`),
  create: (name: string, input: { expires_days: number; password?: string; label?: string; embed?: { sites: string[]; signed: boolean; clicks?: boolean } }) =>
    request<CreatedLink>('POST', `/api/dashboards/${enc(name)}/links`, input),
  revoke: (name: string, prefix: string) => request<{ ok: true }>('DELETE', `/api/dashboards/${enc(name)}/links/${enc(prefix)}`),
  open: (token: string, key?: string, lang?: string | null) => getJson<SharedDashboard>(`/api/shared/${enc(token)}${inLanguage(lang)}`, key),
  unlock: (token: string, password: string) => request<{ key: string }>('POST', `/api/shared/${enc(token)}/unlock`, { password }),
  data: (token: string, params: URLSearchParams, key?: string, signal?: AbortSignal) =>
    getJson<DashboardData>(`/api/shared/${enc(token)}/data?${params.toString()}`, key, signal),
};

export const teamSharing = {
  forDashboard: (name: string) => request<DashboardTeams>('GET', `/api/dashboards/${enc(name)}/teams`),
  share: (name: string, team: string, mode: TeamShareMode) => request<DashboardTeams>('POST', `/api/dashboards/${enc(name)}/teams`, { team, mode }),
  unshare: (name: string, team: string) => request<DashboardTeams>('DELETE', `/api/dashboards/${enc(name)}/teams/${team.split('/').map(enc).join('/')}`),
  received: () => request<{ shares: ReceivedShare[] }>('GET', '/api/team-shares'),
  open: (id: string, lang?: string | null) => getJson<SharedDashboard>(`/api/team-shares/${enc(id)}${inLanguage(lang)}`),
};
