/** Filters saved as views on a dashboard. */

import { enc, request } from './client';
import type { SavedView, SavedViewCreated } from '../../../src/shared/api/views';
export type { SavedView } from '../../../src/shared/api/views';

const path = (name: string) => `/api/dashboards/${enc(name)}/views`;

export const views = {
  list: (name: string) => request<{ views: SavedView[] }>('GET', path(name)),
  save: (name: string, input: { name: string; query: string; default?: boolean; shared?: boolean }) => request<SavedViewCreated>('POST', path(name), input),
  update: (name: string, id: string, input: { name?: string; default?: boolean; shared?: boolean }) => request<SavedView>('PATCH', `${path(name)}/${enc(id)}`, input),
  remove: (name: string, id: string) => request<{ ok: true }>('DELETE', `${path(name)}/${enc(id)}`),
};
