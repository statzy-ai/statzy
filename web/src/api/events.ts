/** The team's calendar: dated events its time charts mark and its assistant reads. */

import { enc, request } from './client';
import type { CalendarEvent, EventArea, EventKind } from '../../../src/shared/api/events';
export { EVENT_KINDS, EVENT_LABEL_MAX, type CalendarEvent, type EventArea, type EventKind, type TeamEvent } from '../../../src/shared/api/events';

/** An event as the form writes it: area, the slug of one of the person's areas, or null for the whole team. */
export interface EventInput {
  day: string;
  end_day: string | null;
  label: string;
  kind: EventKind;
  area: string | null;
}

export const events = {
  /**
   * The events that touch a span of days (YYYY-MM-DD, both included): the whole team's and the person's areas'.
   * areas: those the person may note an event for, besides the whole team.
   */
  list: (from: string, to: string) =>
    request<{ events: CalendarEvent[]; can_edit: boolean; areas: EventArea[] }>('GET', `/api/events?${new URLSearchParams({ from, to }).toString()}`),
  create: (input: EventInput) => request<{ event: CalendarEvent }>('POST', '/api/events', input),
  update: (id: string, input: EventInput) => request<{ event: CalendarEvent }>('PUT', `/api/events/${enc(id)}`, input),
  remove: (id: string) => request<{ ok: true }>('DELETE', `/api/events/${enc(id)}`),
};
