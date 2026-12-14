/** The HTTP API's contract for the links that open a published dashboard for someone outside the team. */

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
