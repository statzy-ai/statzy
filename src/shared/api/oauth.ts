/** The HTTP API's contract for connecting AI clients with OAuth: the consent page, and the applications a person connected. */

/** GET /api/oauth/requests/:id: who asks, where the answer goes, and the person's teams. */
export interface ConnectRequest {
  client: string;
  /** Where the answer goes, as people can check it: the site, or localhost for an application on this computer. */
  sent_to: string;
  teams: { ref: string; name: string; organization: string; role: string }[];
}

/** An application a person connected to one of their teams, that still works (GET /api/me/connected-apps). */
export interface ConnectedApp {
  id: string;
  client: string;
  client_uri: string | null;
  /** The team, as organization/team. */
  team: string;
  team_name: string;
  created_at: string;
  last_used_at: string | null;
  /** Its tokens are offered only the tools that read. */
  read_only: boolean;
}
