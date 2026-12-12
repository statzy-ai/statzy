import { BlockList, isIP } from 'node:net';
import { audit, auditPerson } from './audit.js';
import type { Db } from './db.js';
import { UserError } from './errors.js';
import { ipv6Groups, Limiter, normalizeAddress } from './limiter.js';
import { MAX_ALLOWED_NETWORKS } from './shared/limits.js';

/**
 * Networks an organization's people may sign in from: CIDR ranges, empty for
 * anywhere. Checked wherever someone is let in for the organization: signing
 * in (every way of it ends in a session), each request of a session (the
 * organization's teams are left out of it from elsewhere), and each request
 * with a personal token or an OAuth connection. Installation admins are never
 * held back, so nobody is locked out of the installation by a wrong list, or a
 * wrong TRUST_PROXY that makes every visitor look like the proxy.
 */

const invalid = (raw: string) =>
  new UserError(`"${raw}" is not an address or a range like 203.0.113.0/24.`, 'invalid', 'org.bad_network', { p1: raw.slice(0, 60) });

/** The network part of an address: the bits past the prefix cleared, written as usual. */
function networkOf(address: string, prefix: number): string {
  if (isIP(address) === 4) {
    const n = address.split('.').reduce((acc, x) => acc * 256 + Number(x), 0);
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    const net = (n & mask) >>> 0;
    return [net >>> 24, (net >>> 16) & 0xff, (net >>> 8) & 0xff, net & 0xff].join('.');
  }
  const groups = ipv6Groups(address)!;
  const cleared = groups.map((g, i) => {
    const keep = Math.max(0, Math.min(16, prefix - i * 16));
    return keep === 0 ? 0 : g & ((0xffff << (16 - keep)) & 0xffff);
  });
  // The shortest spelling (RFC 5952), as a URL writes it.
  return new URL(`http://[${cleared.map((g) => g.toString(16)).join(':')}]`).hostname.slice(1, -1);
}

/** A range as one spelling ("10.0.0.0/8", "2001:db8::/32"); an address alone is a range of one. Null when it is neither. */
export function parseNetwork(raw: string): string | null {
  const parts = raw.trim().split('/');
  const text = parts[0]!.trim();
  // A plain address: no port, no brackets, no name.
  if (parts.length > 2 || !isIP(text)) return null;
  const address = normalizeAddress(text)!;
  const max = isIP(address) === 4 ? 32 : 128;
  const prefix = parts[1] === undefined ? max : /^\d{1,3}$/.test(parts[1].trim()) ? Number(parts[1].trim()) : NaN;
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > max) return null;
  return `${networkOf(address, prefix)}/${prefix}`;
}

/** The list as an admin typed it (one per line, or separated by commas), each range checked; duplicates once. */
export function parseNetworks(input: unknown): string[] {
  const items = Array.isArray(input) ? input : typeof input === 'string' ? input.split(/[\s,;]+/) : null;
  if (!items) throw new UserError('networks must be a list of ranges.', 'invalid', 'org.bad_networks');
  const out: string[] = [];
  for (const item of items) {
    const raw = String(item).trim();
    if (!raw) continue;
    const range = parseNetwork(raw);
    if (!range) throw invalid(raw);
    if (!out.includes(range)) out.push(range);
  }
  if (out.length > MAX_ALLOWED_NETWORKS) {
    throw new UserError(`At most ${MAX_ALLOWED_NETWORKS} networks.`, 'invalid', 'org.too_many_networks', { p1: MAX_ALLOWED_NETWORKS });
  }
  return out;
}

/** Lists checked often, ready: each list read from the database is the same few strings. */
const ready = new Map<string, BlockList>();

function blockList(networks: readonly string[]): BlockList {
  const key = networks.join(',');
  let list = ready.get(key);
  if (!list) {
    list = new BlockList();
    for (const n of networks) {
      const [net, bits] = n.split('/') as [string, string];
      list.addSubnet(net, Number(bits), isIP(net) === 6 ? 'ipv6' : 'ipv4');
    }
    if (ready.size > 500) ready.clear();
    ready.set(key, list);
  }
  return list;
}

/** Whether an address is in the list; any address is when the list is empty, none when the server cannot tell it. */
export function inNetworks(address: string | undefined, networks: readonly string[]): boolean {
  if (!networks.length) return true;
  const a = normalizeAddress(address);
  if (!a) return false;
  return blockList(networks).check(a, isIP(a) === 6 ? 'ipv6' : 'ipv4');
}

export const outsideNetworks = () => new UserError('Your organization only allows sign-in from its networks.', 'forbidden', 'auth.network');

/**
 * The organizations a person belongs to (by a team, or as their admin), and
 * those whose list leaves this address out: none for an installation admin.
 */
export async function networksOf(db: Db, userId: string, address: string | undefined): Promise<{ organizations: number; outside: Set<string> }> {
  const rows = await db.query<{ id: string; allowed_networks: string[]; exempt: boolean }>(
    `SELECT o.id, o.allowed_networks, (SELECT u.is_admin FROM users u WHERE u.id = $1) AS exempt
       FROM organizations o
      WHERE o.id IN (SELECT t.organization_id FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.user_id = $1)
         OR o.id IN (SELECT a.organization_id FROM organization_admins a WHERE a.user_id = $1)`,
    [userId],
  );
  const outside = new Set(rows.filter((r) => !r.exempt && !inNetworks(address, r.allowed_networks)).map((r) => r.id));
  return { organizations: rows.length, outside };
}

/** Refusals written down once an hour for a person and an organization: a tool calling from outside every minute is one line. */
const REFUSALS = new Limiter('network-refused', 1, 3_600_000);

/**
 * Signing in from here: refused when every organization of the person leaves
 * the address out (one that allows it is enough: the others' teams are left
 * out of the session). Written in their organizations' activity logs.
 */
export async function checkSignInNetwork(db: Db, userId: string, address: string | undefined, via: string): Promise<void> {
  const { organizations, outside } = await networksOf(db, userId, address);
  if (!outside.size || outside.size < organizations) return;
  if (await REFUSALS.take(db, `${userId}:sign-in`)) await auditPerson(db, userId, { action: 'auth.network_refused', details: { via, address: address ?? null } });
  throw outsideNetworks();
}

/** A personal token or an OAuth connection of an organization, used from here: whether its list allows it. */
export async function tokenAllowed(db: Db, who: { userId: string; email: string; organizationId: string; teamId: string }, address: string | undefined, via: string): Promise<boolean> {
  const [r] = await db.query<{ allowed_networks: string[]; exempt: boolean }>(
    'SELECT o.allowed_networks, (SELECT u.is_admin FROM users u WHERE u.id = $2) AS exempt FROM organizations o WHERE o.id = $1',
    [who.organizationId, who.userId],
  );
  if (!r || r.exempt || inNetworks(address, r.allowed_networks)) return true;
  if (await REFUSALS.take(db, `${who.userId}:${who.organizationId}`)) {
    await audit(db, { organizationId: who.organizationId, teamId: who.teamId, actorId: who.userId, action: 'auth.network_refused', target: who.email, details: { via, address: address ?? null } });
  }
  return false;
}
