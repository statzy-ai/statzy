import type { Dashboard, FilterValues } from '../../api';
import { t } from '../../i18n';
import { ChoiceGroup } from '../../choices';
import { downloadShown } from './exportPage';
import { changeFilters, clickedFilters } from './filters';
import { openLink, type FrameRequest } from './frame';
import { own } from './payload';

/** A detail list the page asks for, by its name. */
export type DrillRequest = Extract<FrameRequest, { type: 'drill' }>;

/**
 * What a page's requests do, the same on a dashboard and a shared one: a
 * table's view is downloaded as it is shown, a whole source as the page
 * downloads it; a detail list opens if the page has it; a link opens after
 * saying where it leads; a click sets the filters it names that the page has,
 * and opens the tab it names, if it is one.
 */
export function answerFrameRequest(
  r: FrameRequest,
  page: {
    /** A dashboard's page, or a shared one's (its detail lists without the datasets behind them). */
    doc: Pick<Dashboard['doc'], 'filters' | 'tabs'> & { drill?: Record<string, unknown> };
    title: string;
    locale: string;
    filterDeps: Record<string, string[]> | undefined;
    values: FilterValues;
    activeTab: string | undefined;
  },
  on: {
    download: (source: string) => void;
    drill: (r: DrillRequest) => void;
    setValues: (values: FilterValues) => void;
    setTab: (tab: string) => void;
  },
): void {
  if (r.type === 'download') {
    if (r.view) downloadShown(r.view, `${page.title}-${r.source}`, page.locale);
    else on.download(r.source);
  } else if (r.type === 'drill') {
    if (own(page.doc.drill, r.name)) on.drill(r);
  } else if (r.type === 'link') void openLink(r.url);
  else {
    const updates = clickedFilters(page.doc.filters, r.values);
    if (Object.keys(updates).length) on.setValues(changeFilters(page.values, { ...page.values, ...updates }, page.filterDeps));
    if (r.tab && r.tab !== page.activeTab && (page.doc.tabs ?? []).some((x) => x.id === r.tab)) on.setTab(r.tab);
  }
}

/** A page's tabs, above its filters: one at a time, with the arrow keys between them. */
export function DashboardTabs({ tabs, active, onChange }: { tabs: { id: string; label: string }[]; active: string | undefined; onChange: (tab: string) => void }) {
  if (!tabs.length) return null;
  return (
    <ChoiceGroup kind="tab" className="tabs dash-tabs" label={t('dash.tabs')} value={active} values={tabs.map((x) => x.id)} onChange={onChange}>
      {(item) =>
        tabs.map((x) => (
          <button key={x.id} {...item(x.id)}>
            {x.label}
          </button>
        ))
      }
    </ChoiceGroup>
  );
}
