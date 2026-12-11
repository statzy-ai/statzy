import type { Db } from './db.js';
import { enqueue } from './jobs.js';
import { log } from './log.js';
import type { ChannelEvent } from './shared/api/admin.js';

/**
 * Something that happened in a team, for the channels that hear of it on their own (channel-events.ts sends it):
 * a job of this kind. Kept apart from the sending: whatever tells of an event queues it without loading how a
 * channel is posted to.
 */
export const CHANNEL_EVENT_JOB = 'channel_event';

/** What a channel gets: a title, its lines, the key figures and a link, in the team's language. */
export interface ChannelNotice {
  event: 'delivery' | 'alert' | 'investigation' | 'test' | ChannelEvent;
  title: string;
  lines: string[];
  figures: { label: string; value: string; change?: string }[];
  url: string;
  open: string;
  footer: string;
  /** The team's reference, organization/team: it stays when the team is renamed. */
  team: string;
  /** The team's name, as people read it. */
  team_name: string;
  dashboard?: string;
  /** What an event is about, by name (a webhook gets it as data): the dataset, who published, the version… */
  data?: Record<string, string>;
}

export interface ChannelEventInput {
  teamId: string;
  event: ChannelEvent;
  /** Where it leads in the app: a path such as /d/sales. */
  href: string;
  /** Names its words fill in: who, which dashboard, which dataset… A webhook also gets them as data. */
  subject: Record<string, string>;
  /** The dashboard it is about, by its slug: told only while the dashboard is published for the whole team. */
  dashboard?: string;
  /** Already written, as an alert's notice with its figures: posted as it is. */
  notice?: ChannelNotice;
  /** Channels that got it already (those an alert posts to): not twice. */
  skip?: string[];
}

let wake: (() => void) | null = null;

/** What posts the waiting events in this process, when it does (startChannelEvents). */
export function onChannelEventQueued(send: (() => void) | null): void {
  wake = send;
}

/**
 * Queues an event for the team's channels that hear of it, when one does and the organization allows channels:
 * posted in a moment, never holding whoever caused it. Never throws: an event that could not be queued is logged.
 */
export async function channelEvent(db: Db, input: ChannelEventInput): Promise<void> {
  try {
    const listening = await db.query(
      `SELECT 1 FROM team_channels c JOIN teams t ON t.id = c.team_id JOIN organizations o ON o.id = t.organization_id
        WHERE c.team_id = $1 AND $2 = ANY(c.events) AND o.channels_allowed AND NOT (c.id::text = ANY($3::text[])) LIMIT 1`,
      [input.teamId, input.event, input.skip ?? []],
    );
    if (!listening.length) return;
    const { teamId, ...payload } = input;
    await enqueue(db, { kind: CHANNEL_EVENT_JOB, teamId, payload: payload as unknown as Record<string, unknown> });
    wake?.();
  } catch (err) {
    log.error('channels', 'An event could not be queued for the team’s channels', err, { event: input.event });
  }
}
