/** A team's calendar: dated events its time charts mark and its assistant reads. */

export const EVENT_KINDS = ['launch', 'incident', 'campaign', 'holiday', 'note'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/** Characters an event's label has at most. */
export const EVENT_LABEL_MAX = 80;
/** Days an event lasts at most. */
export const EVENT_DAYS_MAX = 366;

/** An event as a chart draws it: its day (or first day), its last day when it lasts several, its words and kind. */
export interface TeamEvent {
  day: string;
  end_day: string | null;
  label: string;
  kind: EventKind;
}

/** An area of the team, as the calendar names it: its slug (id) and its name. */
export interface EventArea {
  id: string;
  name: string;
}

/**
 * An event as the calendar lists it: who wrote it, its id to change it, and its area when it is one area's (its
 * members and the team's leads read it, and the area's dashboards mark it); null when it is the whole team's.
 */
export interface CalendarEvent extends TeamEvent {
  id: string;
  created_by: string | null;
  area: EventArea | null;
}

/** An event as the form writes it: area, the slug of one of the person's areas, or null for the whole team. */
export interface EventInput {
  day: string;
  end_day: string | null;
  label: string;
  kind: EventKind;
  area: string | null;
}

/** The events that touch a span of days, whether the person may change them, and the areas they may note one for. */
export interface CalendarPage {
  events: CalendarEvent[];
  can_edit: boolean;
  areas: EventArea[];
}
