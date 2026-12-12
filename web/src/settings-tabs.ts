import {
  AppWindow,
  Archive,
  Blocks,
  BookOpen,
  Bot,
  CalendarClock,
  Database,
  Eye,
  FileCode2,
  FlaskConical,
  History,
  Network,
  Palette,
  Plug,
  Puzzle,
  Send,
  Settings2,
  Shapes,
  ShieldCheck,
  Sparkles,
  Users,
  type LucideIcon,
} from 'lucide-react';

/**
 * The sections of a team's and an organization's settings, each at its own
 * address (?tab=): the settings pages draw their menus from these lists, and
 * the search (Ctrl+K) offers each one, so neither can miss a section.
 */

export const TEAM_TABS = ['general', 'channels', 'members', 'areas', 'service', 'connections', 'agents', 'datasets', 'extracts', 'plugins', 'components', 'pages', 'guides', 'apps', 'evals', 'usage', 'scheduled', 'activity'] as const;
export type TeamTab = (typeof TEAM_TABS)[number];

/** The section a team's settings open on, at the address without ?tab=. */
export const TEAM_HOME_TAB: TeamTab = 'members';

/** The sections, grouped the way people look for them, each with its icon. */
export const TEAM_TAB_GROUPS: { key: string; tabs: { tab: TeamTab; icon: LucideIcon }[] }[] = [
  { key: 'team', tabs: [{ tab: 'general', icon: Settings2 }, { tab: 'channels', icon: Send }] },
  { key: 'people', tabs: [{ tab: 'members', icon: Users }, { tab: 'areas', icon: Shapes }, { tab: 'service', icon: Bot }] },
  { key: 'data', tabs: [{ tab: 'connections', icon: Plug }, { tab: 'agents', icon: Network }, { tab: 'datasets', icon: Database }, { tab: 'extracts', icon: CalendarClock }] },
  { key: 'dashboards', tabs: [{ tab: 'plugins', icon: Puzzle }, { tab: 'components', icon: Blocks }, { tab: 'pages', icon: FileCode2 }] },
  { key: 'assistant', tabs: [{ tab: 'guides', icon: BookOpen }, { tab: 'apps', icon: AppWindow }, { tab: 'evals', icon: FlaskConical }] },
  { key: 'record', tabs: [{ tab: 'usage', icon: Eye }, { tab: 'scheduled', icon: CalendarClock }, { tab: 'activity', icon: History }] },
];

export const teamSettingsHref = (team: string, tab: TeamTab): string => `/admin/t/${team}${tab === TEAM_HOME_TAB ? '' : `?tab=${tab}`}`;

export const ORG_TABS = ['general', 'assistant', 'security', 'privacy', 'appearance', 'activity'] as const;
export type OrgTab = (typeof ORG_TABS)[number];

export const ORG_HOME_TAB: OrgTab = 'general';

/** The organization's settings by subject, as the team's are. */
export const ORG_TAB_ICONS: { tab: OrgTab; icon: LucideIcon }[] = [
  { tab: 'general', icon: Users },
  { tab: 'assistant', icon: Sparkles },
  { tab: 'security', icon: ShieldCheck },
  { tab: 'privacy', icon: Archive },
  { tab: 'appearance', icon: Palette },
  { tab: 'activity', icon: History },
];

export const orgSettingsHref = (org: string, tab: OrgTab): string => `/admin/o/${org}${tab === ORG_HOME_TAB ? '' : `?tab=${tab}`}`;
