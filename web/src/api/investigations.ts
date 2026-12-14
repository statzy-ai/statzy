/** Scheduled questions to the assistant. */

import { enc, request } from './client';
import type { Investigation, InvestigationInput, InvestigationsPage } from '../../../src/shared/api/schedules';
export type { Investigation, InvestigationError, InvestigationInput, InvestigationsPage } from '../../../src/shared/api/schedules';

export const investigations = {
  list: () => request<InvestigationsPage>('GET', '/api/investigations'),
  create: (input: InvestigationInput) => request<Investigation>('POST', '/api/investigations', input),
  update: (id: string, input: Partial<InvestigationInput> & { paused?: boolean }) => request<Investigation>('PUT', `/api/investigations/${enc(id)}`, input),
  remove: (id: string) => request<{ ok: true }>('DELETE', `/api/investigations/${enc(id)}`),
  /** Runs it within a minute, as at its time. */
  run: (id: string) => request<Investigation>('POST', `/api/investigations/${enc(id)}/run`),
};
