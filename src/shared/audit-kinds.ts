/**
 * The kinds of action a reader of the activity log picks from. Each is a list of actions the platform records:
 * exactly, or a family by its prefix with a dot ("member."). Every action recorded belongs to one kind, and one
 * only (test/audit-kinds.test.ts reads them in the server's code): an organization's sign-in settings
 * (org.sso, org.two_factor…) are security, its other settings the organization.
 */
export const AUDIT_KINDS = {
  people: ['member.', 'invitation.', 'area.', 'team.', 'org_admin.', 'person.', 'service.'],
  security: [
    'auth.',
    'two_factor.',
    'password.',
    'session.',
    'sso.',
    'scim.',
    'token.',
    'oauth.',
    'domain.',
    'org.sso',
    'org.sso_removed',
    'org.scim_token',
    'org.scim_token_removed',
    'org.two_factor',
    'org.sessions',
    'org.networks',
  ],
  dashboards: ['dashboard.', 'share.', 'schedule.', 'channel.', 'component.', 'design.', 'comment.', 'page.', 'event.'],
  data: ['connection.', 'dataset.', 'file.', 'agent.', 'extract.', 'metric.', 'data.'],
  assistant: ['ai.', 'analysis.', 'investigation.', 'guide.', 'app.', 'eval.', 'assistant.'],
  organization: [
    'org.audit_sink',
    'org.audit_sink_removed',
    'org.channels',
    'org.delivery_domains',
    'org.retention',
    'org.share_links',
    'org.usage_names',
    'organization.',
    'plugin.',
    'audit.',
    'setup',
  ],
} as const satisfies Record<string, readonly string[]>;

export type AuditKind = keyof typeof AUDIT_KINDS;

/** The kinds an action belongs to: one, for every action the platform records. */
export function auditKindsOf(action: string): AuditKind[] {
  return (Object.keys(AUDIT_KINDS) as AuditKind[]).filter((kind) => AUDIT_KINDS[kind].some((f) => (f.endsWith('.') ? action.startsWith(f) : action === f)));
}
