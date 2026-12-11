import type { Principal } from './auth.js';
import { Dashboards, type PlatformServices } from './dashboards/service.js';
import { readership } from './readership.js';

/**
 * Who reads the team's dashboards, as the assistant may ask it ("which dashboards does nobody open?"), with the
 * same reach as the web app: a team lead gets the team's usage (dashboards, datasets nothing reads, members not
 * active lately); anyone else, how often the dashboards they may change were opened. Readers' names only where the
 * organization shows them; never an email address.
 */
export async function usageFor(services: PlatformServices, who: Principal, input: { days?: number | undefined; dashboard?: string | undefined }) {
  const days = input.days === 90 ? 90 : 30;
  const boards = new Dashboards(services, who);
  if (input.dashboard) return { dashboard: input.dashboard, ...(await boards.usage(input.dashboard, days)) };
  if (who.role === 'lead') {
    const r = await readership(services.db, { id: who.teamId, organizationId: who.organizationId }, days);
    return {
      scope: 'team' as const,
      ...r,
      dashboards: r.dashboards.filter((d) => !d.archived),
      absent_members: r.absent_members.map((m) => ({ name: m.name, role: m.role, last_seen_at: m.signed_in_at })),
      note: 'opens and readers are visits by members (counted once in half an hour); link_opens are visits through share links.',
    };
  }
  const mine = (await boards.list({ scope: 'all' })).dashboards.filter((d) => d.can_edit).slice(0, 50);
  const out = [];
  for (const d of mine) {
    const { days: _days, ...counts } = await boards.usage(d.name, days);
    out.push({ name: d.name, title: d.title, published: d.published, ...counts });
  }
  return { scope: 'dashboards you may change' as const, days, dashboards: out };
}
