import { createContext, useContext, useEffect } from 'react';
import { t } from './i18n';

/**
 * What a page can ask of the tab it is in (tabs.tsx), apart from the tabs
 * themselves: a page that also opens outside the workspace (a shared
 * dashboard, opened from a link) imports this instead of the tab bar, and
 * reaches no tab there.
 */

/** What a page can tell its tab, and ask of it. */
export interface TabApi {
  id: string;
  /** In front: the page on screen. */
  active: boolean;
  setTitle(title: string): void;
  setBusy(busy: boolean): void;
  /** The whole tab holds changes not saved, or none. */
  setUnsaved(unsaved: boolean): void;
  /** One form of the page holds changes not saved, or none: the tab does while any of its forms does. */
  markUnsaved(form: string, unsaved: boolean): void;
  open(url: string, focus: boolean): void;
  /** Brings forward the tab of that part of the app, or opens one: this tab stays as it is. */
  show(url: string): void;
  /** Closes this tab, without keeping it among the closed ones (what it showed is gone). */
  close(): void;
}

/** Given by the tabs to the page in each one (TabHost). */
export const TabContext = createContext<TabApi | null>(null);

/** The tab the page is in, if any. */
export const useTab = () => useContext(TabContext);

/** Whether the page is the one on screen (always, outside tabs). */
export const useTabActive = () => useContext(TabContext)?.active ?? true;

/** Names the page's tab (and the window, while it is in front); outside tabs, the window. */
export function useTabTitle(title: string | null | undefined) {
  const tab = useTab();
  const setTitle = tab?.setTitle;
  useEffect(() => {
    if (title && setTitle) setTitle(title);
    else if (title && !tab) document.title = `${title} · ${t('app.name')}`;
  }, [title, setTitle, tab]);
}
