/**
 * The HTTP API's contract (see access.ts) for the links that open a published dashboard for someone outside the
 * team, and for dashboards shared with other teams of the organization.
 */

import type { TeamShareMode, Visibility } from './access.js';
import type { Look } from '../template.js';
import type { DashboardFilter, DashboardLanguage, FrameComponents, OutsidePage } from './dashboards.js';
import type { DesignSystemInfo } from './design.js';
import type { DataFormat } from './session.js';

/** A link as its dashboard's editors see it; the token itself is shown once, when it is created. */
export interface ShareLink {
  prefix: string;
  label: string;
  created_by: string | null;
  created_at: string;
  expires_at: string | null;
  password: boolean;
  last_used_at: string | null;
  uses: number;
  /** Stopped: its creator can no longer edit the dashboard, so it does not open until they can again. */
  status: 'active' | 'stopped' | 'expired' | 'revoked';
  /** Sites whose pages may show it in a frame; none: it opens only on its own. */
  embed_sites: string[];
  /** Each view needs a token the site's server signs with the link's secret. */
  signed: boolean;
  /** The sites that show it hear what the viewer clicks. */
  clicks?: boolean;
}

/** A link just created: its addresses and, for a signed one, its secret, shown this once. */
export interface CreatedLink {
  url: string;
  prefix: string;
  expires_at: string | null;
  embed_sites: string[];
  /** The page other sites show in a frame, when it may be embedded. */
  embed_url?: string;
  /** What a site's server signs each view's token with (signed links only). */
  secret?: string;
}

/** A published page as a link shows it: what drawing and filtering need, not which datasets or parameters are behind it. */
export interface SharedDoc {
  title: string;
  description?: string;
  filters?: DashboardFilter[];
  tabs?: { id: string; label: string }[];
  look?: Look;
  data: Record<string, { label: string }>;
  drill: Record<string, { label: string; inputs: string[] }>;
  html: string;
}

/** A dashboard as a share link shows it: the published version, without the datasets behind it. */
export interface SharedDashboard {
  title: string;
  description: string;
  version: { number: number; saved_at: string };
  team: string;
  doc: SharedDoc;
  frame_html: string;
  /** The images its page shows (pt-image), as data: addresses by their id. */
  assets?: Record<string, string>;
  frame_plugins: string[];
  /** List filters whose choices follow other filters: changing those clears them. */
  filter_deps?: Record<string, string[]>;
  locale: string;
  currency: string;
  /** The design system it is drawn with, as its own team draws it; null: the platform's look. */
  design: DesignSystemInfo | null;
  /** The script of its team's own components (approved versions), by address and hash; null: none. */
  frame_components?: FrameComponents | null;
  /** Filters a signed view's token fixes: not offered to the viewer. */
  fixed?: string[];
  /** Embedded: the page tells the site that shows it what the viewer clicks (pt-embed-click). */
  clicks?: boolean;
  /** A page made outside the platform draws it. */
  page?: OutsidePage | null;
  /** Formats plugins add to download data in, besides CSV. */
  data_formats?: DataFormat[];
  /** The language it is written in, the one it is shown in when translated, and those it has translations into. */
  language?: DashboardLanguage;
}

/** A dashboard another team of the organization shares with the team the person works in. */
export interface ReceivedShare {
  id: string;
  title: string;
  /** The team it comes from. */
  team: string;
  mode: TeamShareMode;
  shared_by: string;
  shared_at: string;
}

/** The other teams a dashboard is shared with, for those who may share it. */
export interface DashboardTeams {
  /** Published for the team or an area: it can be shared with other teams. */
  can_share: boolean;
  published: boolean;
  visibility: Visibility;
  /** The other teams of the organization. */
  teams: { ref: string; name: string }[];
  /** working: false while it may not be shared (made private, unpublished, or whoever shared it can no longer share it). */
  shares: { team: string; team_name: string; mode: TeamShareMode; shared_by: string; shared_at: string; working: boolean }[];
}

/** A dashboard's links, for those who can edit it: whether its organization allows them, and where their addresses start. */
export interface DashboardLinks {
  enabled: boolean;
  links: ShareLink[];
  url_base: string;
  embed_base: string;
}
