/** The HTTP API's contract for comments on a dashboard's blocks (/api/dashboards/:name/comments). */

/** A comment on a block of a dashboard. */
export interface DashboardComment {
  id: string;
  author: string | null;
  mine: boolean;
  /** Null once deleted: the comment keeps its place in the thread. */
  body: string | null;
  mentions: { id: string; name: string }[];
  created_at: string;
  edited_at: string | null;
}

/** A thread of comments on one block. */
export interface CommentThread {
  id: string;
  block: string;
  resolved: boolean;
  resolved_by: string | null;
  resolved_at: string | null;
  /** The person asking may mark it resolved or open it again: its author, an editor of the dashboard or a lead. */
  can_resolve: boolean;
  comments: DashboardComment[];
}

/** Someone who sees the dashboard: a comment may mention them. */
export interface CommentPerson {
  id: string;
  name: string;
  me: boolean;
}

/** What a comment says, and the people it mentions (written in it as @Name). */
export interface CommentInput {
  body: string;
  mentions: string[];
}

/** GET /api/dashboards/:name/comments: the newest threads the person may read, and the people a comment may mention. */
export interface CommentList {
  threads: CommentThread[];
  /** Some older threads are not listed. */
  older: boolean;
  /** A team lead: may delete anyone's comment. */
  can_moderate: boolean;
  people: CommentPerson[];
}
