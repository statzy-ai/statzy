/** The HTTP API's contract for the bell (GET /api/notifications): its kinds, and one notification as the app gets it. */

export const NOTIFICATION_KINDS = ['comment.mention', 'comment.reply', 'dashboard.shared', 'component.review', 'schedule.paused', 'schedule.failing', 'dataset.late', 'file.refresh_failed', 'dataset.schema_changed', 'dataset.checks_failed', 'guide.suggestion', 'metric.proposed', 'assistant.checks', 'alert.fired'] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Kinds that also come by email: a person may turn the emails off as well as the bell's. */
export const EMAIL_KINDS: readonly NotificationKind[] = ['comment.mention', 'comment.reply'];

/** Kinds that also come as a push to the browsers a person allows: someone waits for an answer, or a figure moved. */
export const PUSH_KINDS: readonly NotificationKind[] = ['comment.mention', 'comment.reply', 'alert.fired'];

/** What a person chose for a kind: in the bell, and for the kinds that also come by email or as a push, there. */
export interface NotificationPref {
  kind: NotificationKind;
  in_app: boolean;
  email?: boolean;
  push?: boolean;
}

/** What a notification says, by name, and the app's path it leads to. */
export interface NotificationSubject {
  /** Where it leads in the app: a path such as /d/sales?comments=… */
  href: string;
  /** Names its words fill in: who, which dashboard, which dataset… */
  [name: string]: string;
}

export interface NotificationItem {
  id: string;
  kind: NotificationKind;
  subject: NotificationSubject;
  created_at: string;
  read: boolean;
  /** The team it happened in (organization/team). */
  team: string;
}
