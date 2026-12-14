import type { Db } from './db.js';
import { UserError } from './errors.js';
import { retimeTeamSchedules } from './scheduled.js';
import { canonicalLocale, isCurrency, isTimeZone } from './shared/template.js';
import { teamRegion, type Services } from './workspace.js';

/**
 * Where a team works, as its leads set it: the currency of its money, its
 * "today" and how its numbers and dates read. Each one left empty takes the
 * installation's (teamRegion reads the result).
 */

export interface TeamRegionSettings {
  currency: string | null;
  time_zone: string | null;
  locale: string | null;
}

/** The team's own regional settings; null where it takes the installation's. */
export async function teamRegionSettings(db: Db, teamId: string): Promise<TeamRegionSettings> {
  const [row] = await db.query<TeamRegionSettings>('SELECT currency, time_zone, locale FROM teams WHERE id = $1', [teamId]);
  return row ?? { currency: null, time_zone: null, locale: null };
}

const textOf = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/**
 * Sets the team's region: an ISO 4217 currency, an IANA time zone and a
 * language-and-country locale, each checked; empty takes the installation's.
 * What the team scheduled goes at its hour in the new zone from its next run on.
 */
export async function setTeamRegion(services: Services, teamId: string, input: { currency?: unknown; time_zone?: unknown; locale?: unknown }): Promise<TeamRegionSettings> {
  const currency = textOf(input.currency)?.toUpperCase() ?? null;
  const timeZone = textOf(input.time_zone);
  const rawLocale = textOf(input.locale);
  const locale = rawLocale === null ? null : canonicalLocale(rawLocale);
  if (currency !== null && !isCurrency(currency)) throw new UserError('Use an ISO 4217 currency code, such as EUR, USD, COP or MXN.', 'invalid', 'team.currency_invalid');
  if (timeZone !== null && !isTimeZone(timeZone)) throw new UserError('Use a time zone such as America/Bogota or Europe/Madrid.', 'invalid', 'team.time_zone_invalid');
  if (rawLocale !== null && !locale) throw new UserError('Use a language and country code such as es-CO, es-ES or en-US.', 'invalid', 'team.locale_invalid');
  const before = (await teamRegion(services, teamId)).timeZone;
  await services.db.query('UPDATE teams SET currency = $2, time_zone = $3, locale = $4 WHERE id = $1', [teamId, currency, timeZone, locale]);
  const after = (await teamRegion(services, teamId)).timeZone;
  if (after !== before) await retimeTeamSchedules(services.db, teamId, after);
  return { currency, time_zone: timeZone, locale };
}
