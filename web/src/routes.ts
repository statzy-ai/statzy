import { CircleHelp, Database, FileSpreadsheet, House, LayoutDashboard, Plug, ScanSearch, Settings, ShieldCheck, Sparkles, WandSparkles, type LucideIcon } from 'lucide-react';
import { t, withTexts, type PageFile, type TextPart } from './i18n';
import { safeDecode } from './router';

/**
 * The app's pages by address, said once: which file each is drawn from (to
 * load it early), the tab it opens in and that tab's name before the page
 * gives one, its icon and colour, and its place in the sidebar. App.tsx draws
 * each page by its id; the tabs, the sidebar and the search read the rest here.
 */

/**
 * Each page is a file of its own, loaded the first time it is shown: the
 * sign-in page, a shared dashboard or a page of the administration do not
 * download the rest of the app, nor its texts: each says which parts of them
 * it shows (locales/parts.ts).
 */
export const pageFiles = {
  login: withTexts(() => import('./pages/Login')),
  account: withTexts(() => import('./pages/Account'), 'account'),
  shared: withTexts(() => import('./pages/SharedView'), 'view'),
  setup: withTexts(() => import('./pages/Setup'), 'account'),
  home: withTexts(() => import('./pages/Home'), 'view', 'common', 'home'),
  connect: withTexts(() => import('./pages/Connect'), 'common', 'account'),
  data: withTexts(() => import('./pages/DataPage'), 'common', 'data'),
  datasetEditor: withTexts(() => import('./pages/DatasetEditor'), 'common', 'data'),
  dashboard: withTexts(() => import('./pages/DashboardView'), 'view', 'common', 'dashboard'),
  wizard: withTexts(() => import('./pages/CreateWizard'), 'view', 'common', 'chat', 'errors'),
  chat: withTexts(() => import('./pages/ChatPanel'), 'view', 'common', 'chat', 'errors'),
  adminHome: withTexts(() => import('./pages/AdminHome'), 'view', 'common', 'settings'),
  adminOrganization: withTexts(() => import('./pages/AdminOrganization'), 'common', 'settings'),
  adminTeam: withTexts(() => import('./pages/AdminTeam'), 'view', 'common', 'settings'),
  security: withTexts(() => import('./pages/TwoFactor'), 'view', 'common', 'account'),
  consent: withTexts(() => import('./pages/OAuthConsent'), 'account'),
};

/** How a part of the app looks in the navigation and on its tabs: its icon and its colour. */
export interface ModuleLook {
  icon: LucideIcon;
  hue: string;
}

/** The parts of the sidebar a page belongs to. */
export type Section = 'home' | 'new' | 'analysis' | 'data' | 'connect' | 'admin';

export type RouteId =
  | 'shared'
  | 'account'
  | 'login'
  | 'consent'
  | 'dashboard'
  | 'teamShare'
  | 'adminOrganization'
  | 'adminTeam'
  | 'admin'
  | 'security'
  | 'new'
  | 'assistant'
  | 'analysis'
  | 'files'
  | 'dataset'
  | 'data'
  | 'connect'
  | 'home';

interface Route {
  id: RouteId;
  match: (path: string) => boolean;
  file: PageFile<unknown>;
  /** Pages of the signed-in app: the tab they open in, its name until the page gives one, their look and section. */
  tab?: (path: string) => string;
  title?: (path: string) => string;
  look?: ModuleLook;
  section?: Section;
}

const LOOKS = {
  dashboard: { icon: LayoutDashboard, hue: 'var(--hue-dashboard)' },
  settings: { icon: Settings, hue: 'var(--hue-settings)' },
  data: { icon: Database, hue: 'var(--hue-data)' },
} satisfies Record<string, ModuleLook>;

/** The first that matches an address is its page. */
const ROUTES: Route[] = [
  // Seen without the app around them: no tab and no sidebar.
  { id: 'shared', match: (p) => sharedLinkAt(p) !== null, file: pageFiles.shared },
  { id: 'account', match: (p) => p.startsWith('/invite/') || p.startsWith('/reset/') || p === '/forgot', file: pageFiles.account },
  { id: 'login', match: (p) => p === '/login', file: pageFiles.login },
  { id: 'consent', match: (p) => p === '/oauth/consent', file: pageFiles.consent },
  // One tab per dashboard, and per dashboard another team shared.
  { id: 'dashboard', match: (p) => p.startsWith('/d/'), file: pageFiles.dashboard, tab: (p) => `d:${safeDecode(p.slice(3))}`, title: (p) => safeDecode(p.slice(3)), look: LOOKS.dashboard, section: 'home' },
  { id: 'teamShare', match: (p) => p.startsWith('/from/'), file: pageFiles.shared, tab: (p) => `from:${safeDecode(p.slice(6))}`, title: () => t('teamShare.tab'), look: LOOKS.dashboard, section: 'home' },
  // The settings share one tab.
  ...(
    [
      ['adminOrganization', (p: string) => p.startsWith('/admin/o/'), pageFiles.adminOrganization],
      ['adminTeam', (p: string) => p.startsWith('/admin/t/'), pageFiles.adminTeam],
      ['admin', (p: string) => p === '/admin' || p.startsWith('/admin/'), pageFiles.adminHome],
    ] as const
  ).map(([id, match, file]): Route => ({ id, match, file, tab: () => 'admin', title: () => t('nav.settings'), look: LOOKS.settings, section: 'admin' })),
  { id: 'security', match: (p) => p === '/security', file: pageFiles.security, tab: () => 'security', title: () => t('tf.page.title'), look: { icon: ShieldCheck, hue: 'var(--hue-settings)' }, section: 'home' },
  { id: 'new', match: (p) => p === '/new', file: pageFiles.wizard, tab: () => 'new', title: () => t('wizard.title'), look: { icon: WandSparkles, hue: 'var(--hue-create)' }, section: 'new' },
  { id: 'assistant', match: (p) => p === '/assistant', file: pageFiles.chat, tab: () => 'assistant', title: () => t('chat.title'), look: { icon: Sparkles, hue: 'var(--hue-create)' }, section: 'new' },
  { id: 'analysis', match: (p) => p === '/analysis', file: pageFiles.chat, tab: () => 'analysis', title: () => t('ana.title'), look: { icon: ScanSearch, hue: 'var(--hue-analysis)' }, section: 'analysis' },
  // The files were a page of their own: their old address opens them where they are now, on the data page.
  { id: 'files', match: (p) => p === '/files', file: pageFiles.data, tab: () => 'files', title: () => t('nav.files'), look: { icon: FileSpreadsheet, hue: 'var(--hue-files)' }, section: 'data' },
  // A dataset written by hand, new or by name, opens in the data page's tab.
  {
    id: 'dataset',
    match: (p) => p === '/data/dataset' || p.startsWith('/data/dataset/'),
    file: pageFiles.datasetEditor,
    tab: () => 'data',
    title: (p) => (p === '/data/dataset' ? t('dsEditor.new') : safeDecode(p.slice('/data/dataset/'.length))),
    look: LOOKS.data,
    section: 'data',
  },
  { id: 'data', match: (p) => p === '/data', file: pageFiles.data, tab: () => 'data', title: () => t('nav.data'), look: LOOKS.data, section: 'data' },
  { id: 'connect', match: (p) => p === '/connect', file: pageFiles.connect, tab: () => 'connect', title: () => t('nav.connect'), look: { icon: Plug, hue: 'var(--hue-connect)' }, section: 'connect' },
  { id: 'home', match: (p) => p === '/', file: pageFiles.home, tab: () => 'home', title: () => t('home.title'), look: { icon: House, hue: 'var(--hue-home)' }, section: 'home' },
];

/** The page at an address; none for one that is no page of the app (a mistyped or stale link). */
export function routeAt(path: string): Route | undefined {
  return ROUTES.find((r) => r.match(path));
}

/**
 * Starts loading the page of the address the app opens at, while the app asks
 * who is signed in, instead of after. A failure is left for the page to show.
 * Its texts wait for the language: their parts are the answer.
 */
export function preloadPage(path: string): readonly TextPart[] {
  // Any other address loads home's: an unknown one shows NotFound there.
  const page = routeAt(path)?.file ?? pageFiles.home;
  page.file().catch(() => undefined);
  return page.parts;
}

/** What the address of a dashboard opened from a link says: its token, and whether it shows inside another site. */
export interface SharedLinkAddress {
  token: string;
  embedded: boolean;
}

/**
 * A dashboard opened from a link, by its address: /s/<token>, or /embed/<token> inside another site's page;
 * null for any other address. It opens for anyone holding the link, signed in or not, without the app around it.
 */
export function sharedLinkAt(path: string): SharedLinkAddress | null {
  if (path.startsWith('/s/')) return { token: safeDecode(path.slice(3)), embedded: false };
  if (path.startsWith('/embed/')) return { token: safeDecode(path.slice(7)), embedded: true };
  return null;
}

/** The look of the part of the app an address belongs to: an address that is no page gets a question mark. */
export function moduleOf(path: string): ModuleLook {
  return routeAt(path)?.look ?? { icon: CircleHelp, hue: 'var(--hue-settings)' };
}

/** The part of the sidebar an address belongs to. */
export function sectionOf(path: string): Section {
  return routeAt(path)?.section ?? 'home';
}
