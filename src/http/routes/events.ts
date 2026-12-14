import { audit } from '../../audit.js';
import type { McpServices } from '../../mcp.js';
import { areasOf, createEvent, deleteEvent, listEvents, updateEvent } from '../../team-events.js';
import { body, memberOf, type ApiApp } from '../kit.js';
import type { CalendarEvent, CalendarPage } from '../../shared/api/events.js';

/**
 * The active team's calendar: everyone in the team reads it; editors and leads write it. Its time charts mark
 * these days, and the assistant reads them before it explains a change. An area's events are read by its members
 * and the team's leads only.
 */
export function eventRoutes(app: ApiApp, services: McpServices) {
  const db = services.db;

  /**
   * The events that touch a span of days: ?from=&to= (YYYY-MM-DD), ?kind= one kind. The whole team's and those of
   * the person's areas; areas: those they may note an event for, besides the whole team (none for a viewer).
   */
  app.get('/api/events', async (c) => {
    const { who } = memberOf(c);
    const areas = await areasOf(db, who);
    const events = await listEvents(db, who.teamId, { from: c.req.query('from'), to: c.req.query('to'), kind: c.req.query('kind') }, areas.map((a) => a.uuid));
    const canEdit = who.role !== 'viewer';
    return c.json({ events, can_edit: canEdit, areas: canEdit ? areas.map(({ id, name }) => ({ id, name })) : [] } satisfies CalendarPage);
  });

  app.post('/api/events', async (c) => {
    const { who } = memberOf(c);
    const event = await createEvent(db, who, (await body(c)) as Record<string, unknown>);
    await audit(db, { organizationId: who.organizationId, teamId: who.teamId, actorId: who.userId, action: 'event.create', target: event.label, details: { day: event.day, kind: event.kind, area: event.area?.id ?? null } });
    return c.json({ event: event satisfies CalendarEvent });
  });

  app.put('/api/events/:id', async (c) => {
    const { who } = memberOf(c);
    const event = await updateEvent(db, who, c.req.param('id'), (await body(c)) as Record<string, unknown>);
    await audit(db, { organizationId: who.organizationId, teamId: who.teamId, actorId: who.userId, action: 'event.update', target: event.label, details: { day: event.day, kind: event.kind, area: event.area?.id ?? null } });
    return c.json({ event: event satisfies CalendarEvent });
  });

  app.delete('/api/events/:id', async (c) => {
    const { who } = memberOf(c);
    await deleteEvent(db, who, c.req.param('id'));
    await audit(db, { organizationId: who.organizationId, teamId: who.teamId, actorId: who.userId, action: 'event.delete', target: c.req.param('id') });
    return c.json({ ok: true });
  });
}
