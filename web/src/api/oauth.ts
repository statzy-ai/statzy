/** Connecting AI clients to a person's account with OAuth: the consent page, and the applications they connected. */

import { enc, request } from './client';
import type { ConnectedApp, ConnectRequest } from '../../../src/shared/api/oauth';
export type { ConnectedApp, ConnectRequest } from '../../../src/shared/api/oauth';

export const oauthApi = {
  request: (id: string) => request<ConnectRequest>('GET', `/api/oauth/requests/${enc(id)}`),
  /** The person's answer: where the browser goes next, back to the application. */
  answer: (id: string, answer: { allow: true; team: string; read_only?: boolean } | { allow: false }) => request<{ redirect: string }>('POST', `/api/oauth/requests/${enc(id)}`, answer),
  apps: () => request<{ apps: ConnectedApp[] }>('GET', '/api/me/connected-apps'),
  disconnect: (id: string) => request<{ ok: true }>('DELETE', `/api/me/connected-apps/${enc(id)}`),
};
