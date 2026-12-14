/** The HTTP API's contract for filters saved as views on a dashboard (/api/dashboards/:name/views). */

/** A view: its filters as the address keeps them; the person's own, or shared by an editor. */
export interface SavedView {
  id: string;
  name: string;
  query: string;
  mine: boolean;
  shared: boolean;
  /** One of the person's own, opened when the address names no filter. */
  is_default: boolean;
  owner: string;
}

/** What saving a view gave: the view, as it was kept. */
export type SavedViewCreated = Pick<SavedView, 'id' | 'name' | 'query' | 'is_default' | 'shared'>;
