import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, Pencil, Sparkles } from 'lucide-react';
import { useChatStatus } from '../queries';
import { api, ApiError, bundles, dashboardBase, dataPaths, downloadFile, errorText, fetchFile, installationExtras, streamFile, type AiUsage, type ChatChange, type ChatContext, type CreatedLink, type Me } from '../api';
import { ComponentControls, contextOf, useComponentSpecs } from './dashboard/ComponentControls';
import { downloadDataUrl, downloadShown, exportName, printPage, usePrintShortcut } from './dashboard/exportPage';
import { LookPicker, useDesignChoices } from './LookPicker';
import { SelectionCard, selectionLabel } from './SelectionCard';
import { currentLanguage, t, type Language } from '../i18n';
import { Link, useLocation, useNavigate } from '../router';
import { useTab, useTabActive, useTabTitle } from '../tabs';
import { forgetDashboard, useMedia, useShell } from '../shell';
import { chooseDataFormat, confirmAction, copyText, EmptyState, ErrorText, Icon, scrollToPoint, shortcutLabel } from '../ui';
import { DashboardHeader, DashboardTitle } from './dashboard/DashboardHeader';
import { SectionJump } from './dashboard/SectionJump';
import { DrillPanel } from './dashboard/DrillPanel';
import { changeFilters, clickedFilters, dataValues, filterValuesFrom, FilterBar, parameterValues, toParams, updatedText } from './dashboard/filters';
import { choiceOf, ViewsMenu } from './dashboard/ViewsMenu';
import { PresentBar, presentOptions, presentParams, usePresentation } from './dashboard/present';
import { DashboardFrame, openLink, type FrameDataEdit, type FrameRequest } from './dashboard/frame';
import { LateNotice } from './dashboard/LateNotice';
import { PageFrame, usePageState } from './dashboard/PageFrame';
import { AssumptionsBody, BlockProperties, Inspector, InspectorEmpty, inspectorPanels, type Panel } from './dashboard/Inspector';
import { ReadingPanel } from './dashboard/ReadingPanel';
import { LanguagesPanel, TranslatedNote } from './dashboard/LanguagesPanel';
import { MoreMenu, moreItems, type MoreMenuProps } from './dashboard/MoreMenu';
import { PaletteActions, type PaletteAction } from '../palette-actions';
import { outlineOf } from './dashboard/outline';
import { frameWrapClass, own, useFramePayload } from './dashboard/payload';
import { PublishPopover } from './dashboard/PublishPopover';
import { StatusStrip } from './dashboard/StatusStrip';
import { StudioOutline } from './dashboard/StudioOutline';
import type { BlockInsert } from './dashboard/BlockLibrary';
import { shownVersionOf, useDashboardData, versionQuery } from './dashboard/useDashboardData';
import { useDashboardDoc } from './dashboard/useDashboardDoc';
import { useDraftHistory } from './dashboard/useDraftHistory';
import { useDraftPresence } from './dashboard/useDraftPresence';
import { PresenceBar } from './dashboard/PresenceBar';
import { useFilterAddress } from './dashboard/useFilterAddress';
import { useFrameSelection } from './dashboard/useFrameSelection';
import { MEDIA } from '../breakpoints';
import { ChoiceGroup } from '../choices';
// Two versions side by side: loaded with the dashboard, whose frame, filters and data it shares.
export { CompareView } from './dashboard/CompareView';

/** The assistant's panel: loaded when it opens (or once the page is idle, with the assistant on), not to read a dashboard. */
const loadChat = () => import('./ChatPanel');
const ChatPanel = lazy(() => loadChat().then((m) => ({ default: m.ChatPanel })));

/**
 * The side panels and dialogs a dashboard opens on request (share, versions, comments, the page, the look's copy,
 * send to me, present): each loaded the first time it opens, or once the page is idle, not to read a dashboard.
 */
const PANELS = {
  share: () => import('./dashboard/SharePanel'),
  access: () => import('./dashboard/AccessPanel'),
  reads: () => import('./dashboard/ReadsPanel'),
  schedule: () => import('./dashboard/SchedulePanel'),
  teamShare: () => import('./dashboard/TeamSharePanel'),
  template: () => import('./dashboard/TemplatePanel'),
  history: () => import('./HistoryPanel'),
  comments: () => import('./dashboard/CommentsPanel'),
  page: () => import('./dashboard/PagePanel'),
  copyLook: () => import('./dashboard/CopyLook'),
  sendToMe: () => import('./dashboard/SendToMe'),
  present: () => import('./dashboard/PresentDialog'),
};
const SharePanel = lazy(() => PANELS.share().then((m) => ({ default: m.SharePanel })));
const AccessPanel = lazy(() => PANELS.access().then((m) => ({ default: m.AccessPanel })));
const ReadsPanel = lazy(() => PANELS.reads().then((m) => ({ default: m.ReadsPanel })));
const SchedulePanel = lazy(() => PANELS.schedule().then((m) => ({ default: m.SchedulePanel })));
const TeamSharePanel = lazy(() => PANELS.teamShare().then((m) => ({ default: m.TeamSharePanel })));
const TemplatePanel = lazy(() => PANELS.template().then((m) => ({ default: m.TemplatePanel })));
const HistoryPanel = lazy(() => PANELS.history().then((m) => ({ default: m.HistoryPanel })));
const CommentsPanel = lazy(() => PANELS.comments().then((m) => ({ default: m.CommentsPanel })));
const PagePanel = lazy(() => PANELS.page().then((m) => ({ default: m.PagePanel })));
const CopyLook = lazy(() => PANELS.copyLook().then((m) => ({ default: m.CopyLook })));
const SendToMe = lazy(() => PANELS.sendToMe().then((m) => ({ default: m.SendToMe })));
const PresentDialog = lazy(() => PANELS.present().then((m) => ({ default: m.PresentDialog })));
/** What a panel shows the first time it opens, while its code comes. */
const PanelLoading = () => <p className="muted small">{t('app.loading')}</p>;

/**
 * A dashboard of the team: read with its filters, selected to ask about a
 * part, edited by touching (the studio) or with the assistant, published,
 * shared and kept tidy. The pieces live in ./dashboard; this page holds them
 * together and keeps what they share: the side panel, edit mode, notices.
 */
export function DashboardView(props: { name: string; me: Me; team: Me['teams'][number]; theme: 'light' | 'dark' }) {
  const { name, team, theme } = props;
  const { query } = useLocation();
  const navigate = useNavigate();
  /** In front: a page left behind in a tab neither scrolls the window nor answers keys. */
  const workspaceTab = useTab();
  const active = useTabActive();
  const shell = useShell();
  // draft, an earlier version by number (editors), or by default the published one.
  const asked = query.get('version');
  const version = asked === 'draft' ? 'draft' : asked && /^\d{1,6}$/.test(asked) ? asked : undefined;

  // In the reader's language when the page has translations into it, unless they ask for it as written. An editor
  // previews the draft in a language from the Languages panel: drafts are otherwise shown to them as written.
  const [asWritten, setAsWritten] = useState(false);
  const [previewLang, setPreviewLang] = useState<Language | null>(null);
  // Each page read tells the draft history (declared below; this only runs once a page arrives) the newest draft.
  const { dash, loading: docLoading, error: docError, reload: reloadDoc } = useDashboardDoc({
    name,
    version,
    team: team.id,
    lang: previewLang ?? (asWritten ? null : currentLanguage()),
    preview: previewLang !== null,
    onRead: (d) => drafts.reconcile(d),
  });
  const page = dash && dash !== 'missing' ? dash : null;
  const tabs = page ? (page.doc.tabs ?? []) : [];
  // The one side panel: the assistant (open when a link names a conversation), the selection, the versions or the assumptions.
  const [panel, setPanel] = useState<Panel | null>(() => (query.has('chat') ? 'assistant' : query.has('comments') ? 'comments' : null));
  const [chatId] = useState(() => query.get('chat'));
  /** The assistant's conversation on screen: kept in the address while the assistant is open, so a reload comes back to it. */
  const [chatOn, setChatOn] = useState(chatId);
  const address = useFilterAddress({ name, query, version, tabs, shownVersion: shownVersionOf(page), chat: panel === 'assistant' ? chatOn : null });
  // Opened without filters or a tab in its address: the person's default view, if they have one, applies.
  // It comes with the dashboard, and applies before any data is asked for: the data is read once, for the view.
  const [viewSettled, setViewSettled] = useState(() => query.has('tab') || Object.keys(filterValuesFrom(query)).length > 0);
  useEffect(() => {
    if (viewSettled || !page) return;
    if (page.default_view && (page.doc.filters ?? []).length > 0) {
      const choice = choiceOf(page.default_view);
      address.setValues(choice.values);
      address.setTab(choice.tab ?? '');
    }
    setViewSettled(true);
    // Once, with the first page read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, viewSettled]);
  const { values, activeTab } = address;
  const { data, loading, error, setError, waited, refresh, reread, params: dataParams, shownVersion } = useDashboardData({
    name,
    dash: viewSettled ? page : null,
    values: dataValues(values, page?.doc.filters),
    activeTab,
  });
  // On a wall screen (?present=1): the app's frame hides, the data is read again, tabs or dashboards take turns.
  const [wall] = useState(() => presentOptions(query));
  usePresentation(wall, {
    tabs,
    activeTab,
    setTab: address.setTab,
    reread,
    next: wall?.list.length
      ? () => {
          const list = wall.list;
          const at = list.indexOf(name);
          const following = list[(at + 1) % list.length]!;
          if (following !== name) navigate(`/d/${encodeURIComponent(following)}?${new URLSearchParams(presentParams(query)).toString()}`);
        }
      : undefined,
  });
  const { selecting, setSelecting, selection, setSelection, command: frameCommand, tell: tellFrame, clear: clearSelection } = useFrameSelection();
  // Editing by touching; undo/redo of any change made in this visit (by hand or by the assistant).
  const [editing, setEditing] = useState(false);
  const drafts = useDraftHistory({
    name,
    draftVersion: page?.draft_version ?? null,
    active,
    editing,
    settled: () => {
      setSelection(null);
      reloadDraft();
    },
  });
  // The team's components and their attributes, for the controls of the studio; loaded the first time it opens.
  const componentSpecs = useComponentSpecs(editing && page?.version.kind === 'draft');
  // The organization's design systems, for the look panel; loaded the first time the studio opens.
  const designChoices = useDesignChoices(editing && page?.version.kind === 'draft');

  const [notice, setNotice] = useState('');
  const [drill, setDrill] = useState<Extract<FrameRequest, { type: 'drill' }> | null>(null);
  // Comments: the threads still open, a block to comment on (from a selection), and a thread an email's link names.
  const [openComments, setOpenComments] = useState<number | null>(null);
  const [commentOn, setCommentOn] = useState<string | null>(null);
  const [commentFocus] = useState(() => query.get('comments'));
  // Once opened, the assistant stays alive behind the other panels, so a running answer is not cut.
  const [chatAlive, setChatAlive] = useState(() => query.has('chat'));
  const [aiUsage, setAiUsage] = useState<AiUsage | null>(null);
  /** Blocks the assistant just changed, marked once the version it saved is on screen. */
  const [highlight, setHighlight] = useState<{ blocks: string[]; version: number } | null>(null);
  /** The page in the frame could not be drawn: what the frame said. */
  const [frameError, setFrameError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // Downloading the page as an image, and the housekeeping of the menu: duplicate, move to an area, archive.
  const [snapshotting, setSnapshotting] = useState(false);
  const [printing, setPrinting] = useState(false);
  // The ask bar tucks into a corner button while the page scrolls down, so it covers no chart, and comes back on the
  // way up, at the end of the page, or when it has the focus.
  const askDock = useRef<HTMLDivElement | null>(null);
  const [askTucked, setAskTucked] = useState(false);
  // The dock as an element in state: listening starts when it is drawn and stops when it goes, not at every render
  // (which would also forget where the last scroll was).
  const [dockEl, setDockEl] = useState<HTMLDivElement | null>(null);
  const dockRef = useCallback((el: HTMLDivElement | null) => {
    askDock.current = el;
    setDockEl(el);
  }, []);
  useEffect(() => {
    const dock = dockEl;
    const scroller = dock?.closest<HTMLElement>('.content');
    if (!dock || !scroller) return;
    let last = scroller.scrollTop;
    const onScroll = () => {
      const top = scroller.scrollTop;
      const atEnd = top + scroller.clientHeight >= scroller.scrollHeight - 80;
      if (atEnd || top < 120 || dock.contains(document.activeElement)) setAskTucked(false);
      else if (top > last + 8) setAskTucked(true);
      else if (top < last - 8) setAskTucked(false);
      if (Math.abs(top - last) > 8) last = top;
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, [dockEl]);
  // The title is said once: the page's heading while it is in view, the bar's breadcrumb once it scrolls under the bar.
  // Without IntersectionObserver the bar always says it, as before.
  const [titleEl, setTitleEl] = useState<HTMLHeadingElement | null>(null);
  const [titleInView, setTitleInView] = useState(typeof IntersectionObserver !== 'undefined');
  useEffect(() => {
    if (!titleEl || typeof IntersectionObserver === 'undefined') return;
    const scroller = titleEl.closest<HTMLElement>('.content');
    const bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topbar-height')) || 52;
    const observer = new IntersectionObserver(([entry]) => setTitleInView(Boolean(entry?.isIntersecting)), { root: scroller, rootMargin: `-${bar}px 0px 0px 0px` });
    observer.observe(titleEl);
    return () => observer.disconnect();
  }, [titleEl]);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState('');
  // The studio: the block picked to change, and a request prepared for the assistant.
  const [picked, setPicked] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ seq: number; text: string; mode?: 'build' | 'analysis' } | null>(null);
  /** A share link just made: its address (and a signed link's secret) is shown once, and kept here until dismissed, wherever the panels go. */
  const [sharedLink, setSharedLink] = useState<CreatedLink | null>(null);
  const focusPending = useRef(false);

  // Editing with others: who else has the draft open, and a newer draft someone else saved, read at once.
  const [changedBy, setChangedBy] = useState<string | null>(null);
  const present = useDraftPresence({
    name,
    enabled: Boolean(page && page.can_edit && page.version.kind === 'draft' && !page.archived),
    editing: editing && page?.version.kind === 'draft',
    block: picked,
    known: () => drafts.latestDraft(),
    onNewer: (p) => {
      // A change of this page still saving reads the draft when it ends.
      if (drafts.busy) return;
      const who = p.saved_by?.name ?? t('live.someone');
      setChangedBy(p.saved_by?.mine ? t('live.changedElsewhere') : t(p.saved_by?.assistant ? 'live.changedWithAssistant' : 'live.changed', { who }));
      reloadDoc();
    },
  });
  usePrintShortcut(active);
  useEffect(() => {
    if (!changedBy) return;
    const timer = window.setTimeout(() => setChangedBy(null), 12_000);
    return () => window.clearTimeout(timer);
  }, [changedBy]);
  const othersEditing = useMemo(() => present.filter((p) => p.editing && p.block).map((p) => ({ block: p.block!, name: p.name })), [present]);

  const status = useChatStatus();
  useEffect(() => setAiUsage(status.data ?? null), [status.data]);

  useEffect(() => {
    if (panel === 'assistant') setChatAlive(true);
  }, [panel]);

  // Ctrl+J (⌘J) opens or closes the assistant beside the dashboard, from anywhere on the page.
  const canAsk = Boolean(aiUsage?.enabled) && page !== null && !page.archived;
  useEffect(() => {
    if (!canAsk || !active) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'j') return;
      e.preventDefault();
      setPanel((now) => (now === 'assistant' ? null : 'assistant'));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canAsk, active]);

  const payload = useFramePayload(page, data, {
    theme,
    loading,
    tab: activeTab,
    version: shownVersion,
    rev: page?.version.number,
    highlight: highlight && page && highlight.version === page.version.number ? highlight.blocks : undefined,
    edits: page?.can_change_data ? page.doc.edits : undefined,
    parameters: parameterValues(values, page?.doc.filters),
  });
  // A page made outside the platform gets the same data, filters and theme, and draws itself.
  const pageState = usePageState(payload, loading);

  /** Saves a change of data made on the page, then reads the page's data again so every block shows it. */
  const saveDataEdit = async (change: FrameDataEdit) => {
    if (!page) throw new Error(t('app.error'));
    await api.changeData(name, change.name, versionQuery(page), change.key, change.values);
    refresh();
  };

  /** Goes to the latest draft, or reads it again when it is on screen. */
  const reloadDraft = () => {
    if (version !== 'draft') address.open('draft');
    else reloadDoc();
  };

  /** Shows a change of the assistant: the draft, with the blocks it changed marked, scrolled to the first one. */
  const reveal = (change: ChatChange & { undone?: boolean }) => {
    if (change.dashboard !== name) return;
    // The page changed: element numbers may point elsewhere now.
    setSelection(null);
    // Marked on the draft as it is now: for an earlier change, the blocks it touched in today's draft.
    setHighlight(change.undone ? null : { blocks: [...change.blocks.added, ...change.blocks.changed], version: Math.max(change.to, drafts.latestDraft() ?? 0) });
    focusPending.current = !change.undone;
    reloadDraft();
  };

  /** A change the assistant just saved (or pinned): it goes on the undo stack, then shows. */
  const record = (change: ChatChange & { undone?: boolean }) => {
    if (change.dashboard !== name) return;
    if (!change.undone) drafts.recordAssistant(change);
    reveal(change);
  };

  const scrollToChange = (viewportTop: number, frame: HTMLElement) => {
    if (!focusPending.current || !active) return;
    focusPending.current = false;
    scrollToPoint(frame, viewportTop - 110);
  };

  const chatContext = (): ChatContext => ({
    dashboard: name,
    version: page ? (page.version.kind === 'history' ? page.version.number : page.version.kind) : version === 'draft' ? 'draft' : 'published',
    ...(activeTab ? { tab: activeTab } : {}),
    filters: values,
    ...(selection ? { selection: { node: selection.node, text: selection.text, rows: selection.rows, ...(selection.point ? { point: selection.point } : {}) } } : {}),
  });

  const startSelecting = () => {
    setEditing(false);
    setSelecting(true);
  };

  // The studio's properties open when a block is picked, not on entering; below 1100 px (STUDIO_NARROW) they float
  // over the canvas (styles.css). Below this width the outline folds above the canvas, so the canvas keeps the page's
  // own width.
  const outlineFolds = useMedia(MEDIA.outlineFolds);
  // On a phone they are a sheet over the lower half: a block picked on the canvas is brought up above it.
  const studioSheet = useMedia(MEDIA.phone);
  const toggleEditing = () => {
    const on = !editing;
    setSelecting(false);
    // What is touched is saved as written: a preview in another language ends.
    if (on) setPreviewLang(null);
    setEditing(on);
    setPicked(null);
    // The properties open when a block is picked (or Look is asked for): an empty column only took the canvas's room.
    setPanel(on ? null : (p) => (p === 'block' || p === 'look' ? null : p));
    // Editing is always on the latest draft.
    if (on && version !== 'draft') reloadDraft();
  };

  // A dashboard is a canvas: opening it folds the navigation, to give it the width. So does starting to edit (the
  // studio's columns), and docking a side panel on a laptop-sized window (1024–1439 px), where beside the menu and the
  // panel the dashboard would have a phone's width. The menu button still shows it; each of these folds it again. The
  // person's own choice for other pages is kept.
  const { setCompact } = shell;
  const panelDocksTight = useMedia(MEDIA.docksTight);
  const docked = panel !== null && panelDocksTight;
  useEffect(() => {
    if (!active) return;
    setCompact(editing ? 'editing' : docked ? 'docked' : 'reading');
    return () => setCompact(false);
  }, [editing, docked, active, setCompact]);
  // A dashboard that is gone names its tab so, not after the address.
  useTabTitle(page ? page.title : dash === 'missing' ? t('notFound.title') : null);

  const outline = useMemo(() => (page ? outlineOf(page.doc.html) : []), [page]);

  /** How to present it on a wall screen, open over the page. */
  const [presenting, setPresenting] = useState(false);
  // Once the dashboard is drawn, the panels' code comes while nothing else is going on, so opening one does not
  // wait; the assistant's too, with the assistant on.
  const drawn = Boolean(page);
  useEffect(() => {
    if (!drawn) return;
    const load = () => {
      for (const panel of Object.values(PANELS)) void panel().catch(() => undefined);
      if (aiUsage?.enabled) void loadChat().catch(() => undefined);
    };
    const idle = (globalThis as { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback;
    const timer = idle ? idle(load) : setTimeout(load, 2_000);
    return () => {
      const cancel = (globalThis as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
      if (idle && cancel) cancel(timer as number);
      else clearTimeout(timer);
    };
  }, [drawn, aiUsage?.enabled]);

  /** "Send it to me" open over the page. */
  const [sendToMe, setSendToMe] = useState(false);
  /** A block just added by hand: picked once the draft that has it is on screen. */
  const [inserted, setInserted] = useState<string | null>(null);
  useEffect(() => {
    if (!inserted || !outline.some((b) => b.name === inserted)) return;
    setInserted(null);
    pick(inserted, true);
    // pick is a new function on each draw; the block appearing is what this waits for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inserted, outline]);

  const pick = (block: string, scroll: boolean) => {
    setPicked(block);
    setPanel('block');
    if (scroll) {
      focusPending.current = true;
      tellFrame({ type: 'edit-pick', block });
    }
  };

  /** Opens the assistant with a request ready to finish and send. */
  const prepare = (text: string, mode?: 'build' | 'analysis') => {
    setPanel('assistant');
    setDraft((d) => ({ seq: (d?.seq ?? 0) + 1, text, ...(mode ? { mode } : {}) }));
  };

  if (dash === null) {
    if (!docError) return <p className="muted page">{t('app.loading')}</p>;
    return (
      <EmptyState
        actions={
          <Link href="/" className="btn">
            {t('dash.back')}
          </Link>
        }
      >
        <ErrorText
          action={
            <button type="button" className="btn btn-small" onClick={reloadDoc} disabled={docLoading}>
              {t('common.retry')}
            </button>
          }
        >
          {docError}
        </ErrorText>
      </EmptyState>
    );
  }
  if (dash === 'missing') {
    return (
      <EmptyState
        actions={
          <Link href="/" className="btn">
            {t('dash.back')}
          </Link>
        }
      >
        {t('dash.notFound')}
      </EmptyState>
    );
  }

  const archived = dash.archived;

  /** Runs an action of the menu or of the archived notice, and shows its error under the title. */
  const housekeeping = async (run: () => Promise<void>) => {
    setMoreBusy(true);
    setMoreError('');
    try {
      await run();
    } catch (err) {
      setMoreError(errorText(err));
    } finally {
      setMoreBusy(false);
    }
  };

  const duplicate = () =>
    void housekeeping(async () => {
      const copy = await api.duplicate(name, t('edit.copyLabel'));
      navigate(`/d/${encodeURIComponent(copy.name)}?version=draft`);
    });

  const move = (area: string | null) =>
    void housekeeping(async () => {
      await api.moveDashboard(name, area);
      reloadDoc();
    });

  const archive = async () => {
    if (!(await confirmAction(t('dash.archive.confirm', { title: dash.doc.title }), { confirm: t('dash.archive') }))) return;
    void housekeeping(async () => {
      await api.archive(name);
      setEditing(false);
      setPanel(null);
      reloadDraft();
    });
  };

  const restoreArchived = () =>
    void housekeeping(async () => {
      await api.restore(name);
      setNotice(t('dash.restored'));
      reloadDraft();
    });

  const deleteForGood = async () => {
    if (!(await confirmAction(t('dash.delete.confirm', { title: dash.doc.title }), { danger: true, confirm: t('dash.delete') }))) return;
    void housekeeping(async () => {
      await api.deleteDashboard(name);
      forgetDashboard(team.id, name);
      navigate('/?state=archived');
      // The dashboard is gone: its tab goes with it.
      workspaceTab?.close();
    });
  };

  const go = (kind: 'draft' | 'published') => address.open(kind === 'draft' ? 'draft' : null);

  /** Shows a version: the latest draft by its name, an earlier one by its number. */
  const viewVersion = (n: number, latest: boolean) => address.open(latest ? 'draft' : String(n));

  /**
   * The page as a PDF, drawn by the server as it is on screen (version, filters,
   * tab). A server without a browser to draw with says so, and the browser
   * prints the page instead; so too when it is busy, or the drawing took too long.
   */
  const pdf = async () => {
    if (printing) return;
    setPrinting(true);
    try {
      const params = dataParams();
      if (activeTab) params.set('tab', activeTab);
      await fetchFile(dataPaths(dashboardBase(name)).pdf(params), exportName(name, 'pdf'));
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'pdf.unavailable' || err.code === 'render.busy' || err.code === 'render.timeout')) await printPage();
      else setError(errorText(err, t('dash.export.pdf')));
    } finally {
      setPrinting(false);
    }
  };

  const download = (source: string) => {
    if (!own(dash.doc.data, source)) return;
    void (async () => {
      // CSV, or a format a plugin adds (Excel): asked only when there is more than CSV.
      const format = await chooseDataFormat(installationExtras().formats, dash.doc.data?.[source]?.label ?? source);
      if (!format) return;
      const params = dataParams();
      if (format.id !== 'csv') params.set('format', format.id);
      await downloadFile(dataPaths(dashboardBase(name)).csv(source, params), exportName(source, format.extension));
    })().catch((err: unknown) => setError(errorText(err)));
  };

  const onFrameRequest = (r: FrameRequest) => {
    if (r.type === 'download') {
      // What a table shows (its search, sort and columns) is written here, as it is; the whole source by the server.
      if (r.view) downloadShown(r.view, `${dash.doc.title}-${r.source}`, dash.locale);
      else download(r.source);
    }
    else if (r.type === 'drill') {
      if (own(dash.doc.drill, r.name)) setDrill(r);
    } else if (r.type === 'link') void openLink(r.url);
    else {
      // A click in the page: the filters it names that the page has, and the tab, if it is one.
      const updates = clickedFilters(dash.doc.filters, r.values);
      if (Object.keys(updates).length) address.setValues(changeFilters(values, { ...values, ...updates }, dash.filter_deps));
      if (r.tab && tabs.some((x) => x.id === r.tab) && r.tab !== activeTab) {
        address.setTab(r.tab);
        document.querySelector('.dash-tabs')?.scrollIntoView({ block: 'nearest' });
      }
    }
  };

  const copyLink = () => {
    void copyText(location.href).then((ok) => {
      if (!ok) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const assumptions = dash.version.kind === 'draft' && dash.can_edit ? (dash.doc.assumptions ?? []) : [];
  /** A page made outside the platform draws this dashboard: no blocks to select, edit by touching or comment on. */
  const outside = dash.page ?? null;
  // A page shown in another language is read, not edited: what is touched is saved as written.
  const translated = dash.language?.translated ?? null;
  const studio = editing && dash.version.kind === 'draft' && !translated;
  // The outline lists the blocks of the tab on screen.
  const pageBlocks = outline.filter((b) => !tabs.length || !b.tab || b.tab === activeTab);
  const pickedBlock = picked ? (pageBlocks.find((b) => b.name === picked) ?? null) : null;
  // "How to read it" is there when the page has something to read, or for editors of the draft to add it.
  const draftEditable = dash.can_edit && !archived && dash.version.kind === 'draft' && !translated;
  const readable = Boolean(dash.doc.description) || /\sdata-(description|if|when)(-off)?=/.test(dash.doc.html);
  const panels = inspectorPanels({
    studio,
    assistant: Boolean(aiUsage?.enabled),
    archived,
    canEdit: dash.can_edit,
    assumptions: assumptions.length,
    reading: readable || draftEditable,
    languages: dash.can_edit && !archived && !outside,
    // Not on an earlier version: comments are on the dashboard, read with the version people see.
    ...(dash.version.kind !== 'history' && !outside ? { comments: openComments ?? dash.open_comments ?? 0 } : {}),
    ...(outside ? { outside: { files: dash.can_edit || Boolean(outside.can_allow) } } : {}),
  });
  const shown = panel && panels.some((p) => p.id === panel) ? panel : null;
  const toggle = (p: Panel) => setPanel((now) => (now === p ? null : p));

  const filters = (dash.doc.filters ?? []).filter((f) => !f.tabs || !activeTab || f.tabs.includes(activeTab));
  const dataStatus = loading
    ? data && tabs.length > 1 && data.tab !== activeTab
      ? t('dash.loadingTab', { tab: tabs.find((x) => x.id === activeTab)?.label ?? '' })
      : t('dash.loading')
    : data
      ? updatedText(data, dash.locale)
      : '';
  // The seconds spent waiting are shown beside the status, but not read out every second.
  const dataWaited = loading && waited >= 2 ? t('dash.waited', { n: waited }) : '';

  // The body of the side panel open (the assistant has its own place, kept alive behind the others).
  let body: ReactNode = null;
  if (shown === 'selection') {
    body = selection ? (
      <SelectionCard
        embedded
        selection={selection}
        dashboard={dash}
        data={data}
        canAsk={Boolean(aiUsage?.enabled)}
        onAsk={() => setPanel('assistant')}
        // A question about the data, not a change to the page.
        onExplain={(question) => prepare(question, 'analysis')}
        // Editors and leads note on the team's calendar what happened on a day of a chart; it shows at once.
        onNoteDay={team.role !== 'viewer' && !outside ? reread : undefined}
        onComment={
          dash.version.kind !== 'history'
            ? () => {
                setCommentOn(selection.block);
                setPanel('comments');
              }
            : undefined
        }
        onClear={clearSelection}
        onPath={(depth) => tellFrame({ type: 'select-path', depth })}
        onSelectAnother={startSelecting}
      />
    ) : (
      <InspectorEmpty>
        <p>{t('sel.empty')}</p>
        <button type="button" className="btn" onClick={startSelecting} disabled={selecting}>
          {t('sel.start')}
        </button>
      </InspectorEmpty>
    );
  } else if (shown === 'share' && dash.archived) {
    // Archived: its links are closed until it is restored, and open again then; they can be revoked meanwhile.
    body = <SharePanel name={name} title={dash.doc.title} filters={[]} published={dash.published} archived created={null} onCreated={setSharedLink} onDismiss={() => setSharedLink(null)} />;
  } else if (shown === 'share') {
    body = (
      <SectionJump>
        {/* By how often each is used: a link to send first, then who sees it, emails, other teams, the team's templates. */}
        <SharePanel
          name={name}
          title={dash.doc.title}
          filters={(dash.doc.filters ?? []).map((f) => f.name)}
          published={dash.published}
          created={sharedLink}
          onCreated={setSharedLink}
          onDismiss={() => setSharedLink(null)}
        />
        {dash.can_share && <AccessPanel name={name} readFor={`${dash.published_version ?? ''}:${dash.visibility}`} onChanged={reloadDoc} />}
        {dash.can_edit && <ReadsPanel name={name} />}
        <SchedulePanel name={name} published={dash.published} audience={`${dash.published_version ?? ''}:${dash.visibility}`} me={props.me.user.email} />
        {dash.can_share && <TeamSharePanel name={name} published={dash.published} visibility={dash.visibility} />}
        {dash.can_share && <TemplatePanel dash={dash} onChanged={reloadDoc} />}
      </SectionJump>
    );
  } else if (shown === 'versions') {
    body = <HistoryPanel name={name} shown={dash.version.number} reloadKey={dash.draft_version} busy={drafts.busy} onView={viewVersion} onRestore={drafts.restore} />;
  } else if (shown === 'block') {
    body = pickedBlock ? (
      <BlockProperties
        block={pickedBlock}
        index={pageBlocks.indexOf(pickedBlock)}
        blocks={pageBlocks}
        busy={drafts.busy}
        canAsk={Boolean(aiUsage?.enabled)}
        onEdit={drafts.applyEdit}
        onAsk={() => prepare(t('studio.askPrefix', { block: pickedBlock.label }))}
      >
        <ComponentControls
          block={pickedBlock.name}
          frameHtml={dash.frame_html}
          specs={componentSpecs.specs}
          failed={componentSpecs.failed}
          context={{ ...contextOf(dash.doc, data), dashboard: name, assets: dash.assets }}
          busy={drafts.busy}
          onEdit={(edit) => drafts.applyEdit(edit, dash.version.number)}
        />
      </BlockProperties>
    ) : (
      <InspectorEmpty>
        <p>{t('studio.none')}</p>
        <p className="small">{t('studio.textHint')}</p>
      </InspectorEmpty>
    );
  } else if (shown === 'look') {
    body = (
      <>
        <p className="muted small">{t('look.title')}</p>
        <LookPicker
          look={dash.doc.look ?? {}}
          onChange={(look) => drafts.applyEdit({ op: 'look', look })}
          theme={theme}
          designs={designChoices}
          preview={false}
          disabled={drafts.busy}
        />
        <CopyLook current={name} disabled={drafts.busy} onCopy={(look) => drafts.applyEdit({ op: 'look', look })} />
      </>
    );
  } else if (shown === 'reading') {
    body = (
      <ReadingPanel
        description={dash.doc.description}
        frameHtml={dash.frame_html}
        tabs={tabs}
        canEdit={draftEditable}
        onDraftElsewhere={dash.can_edit && !archived && dash.version.kind !== 'draft'}
        busy={drafts.busy}
        error={drafts.status?.kind === 'error' ? drafts.status.text : undefined}
        onEdit={(edit) => drafts.applyEdit(edit, dash.version.number)}
      />
    );
  } else if (shown === 'comments') {
    body = (
      <CommentsPanel
        name={name}
        blocks={outline.map((b) => ({ name: b.name, label: b.label }))}
        startOn={commentOn}
        onStarted={() => setCommentOn(null)}
        focus={commentFocus}
        onOpenCount={setOpenComments}
        readOnly={archived}
      />
    );
  } else if (shown === 'page') {
    body = (
      <PagePanel
        dash={dash}
        onUploaded={(saved) => {
          setNotice(saved.status === 'unchanged' ? t('page.unchanged') : t('page.uploaded', { n: saved.version }));
          reloadDraft();
        }}
        onAllowed={reloadDoc}
      />
    );
  } else if (shown === 'languages') {
    body = (
      <LanguagesPanel
        name={name}
        draftVersion={dash.draft_version}
        busy={drafts.busy}
        canTranslate={Boolean(aiUsage?.enabled)}
        preview={previewLang}
        onPreview={(lang) => {
          setPreviewLang(lang);
          if (!lang) return;
          // The draft is what is previewed, not to be touched meanwhile.
          setEditing(false);
          if (version !== 'draft') address.open('draft');
        }}
        onSaved={reloadDraft}
      />
    );
  } else if (shown === 'assumptions') {
    body = <AssumptionsBody assumptions={assumptions} busy={drafts.busy} onChecked={(keep) => drafts.applyEdit({ op: 'assumptions', keep })} />;
  }

  /** A block added by hand: after the one picked (or the tab's last), then picked, its settings open beside it. */
  const insert = (block: BlockInsert) => {
    const after = picked && pageBlocks.some((b) => b.name === picked) ? picked : (pageBlocks.at(-1)?.name ?? null);
    setInserted(block.block);
    return drafts.saveEdit({ op: 'insert', ...block, after, ...(after === null && activeTab ? { tab: activeTab } : {}) });
  };

  const outlinePanel = (
    <StudioOutline
      blocks={pageBlocks}
      picked={picked}
      onPick={(block) => pick(block, true)}
      canAsk={Boolean(aiUsage?.enabled)}
      onPrepare={prepare}
      onInsert={insert}
      sources={(dash.doc.data ?? {}) as Record<string, { dataset: string }>}
      names={outline.map((b) => b.name)}
      plugins={dash.frame_plugins}
      components={dash.frame_components}
      locale={dash.locale}
      folds={outlineFolds}
    />
  );

  const more: MoreMenuProps = {
    dash,
    busy: moreBusy,
    onSelect: outside ? undefined : startSelecting,
    onHistory: () => setPanel('versions'),
    onLanguages: dash.can_edit && !archived && !outside ? () => setPanel('languages') : undefined,
    onSwitch: () => go(dash.version.kind === 'published' ? 'draft' : 'published'),
    onCopyLink: copyLink,
    onDuplicate: duplicate,
    onMove: move,
    onArchive: () => void archive(),
    onComments: dash.version.kind !== 'history' && !outside && !studio ? () => setPanel('comments') : undefined,
    onShare: dash.can_edit && !studio ? () => setPanel('share') : undefined,
    onPresent: dash.published && !studio ? () => setPresenting(true) : undefined,
    // The version on screen: the published one, or else the latest draft.
    onDownloadFiles: dash.can_edit ? () => void housekeeping(() => bundles.download(name, dash.version.kind === 'published' ? 'published' : 'draft')) : undefined,
  };
  // The search (Ctrl+K) offers the header's buttons and the "More" menu, as they stand.
  const paletteActions: PaletteAction[] = [
    ...(dash.can_edit && !archived && !outside ? [{ id: 'edit', label: editing ? t('edit.done') : t('edit.mode'), icon: editing ? Check : Pencil, run: toggleEditing }] : []),
    ...(dash.can_edit && !archived && outside ? [{ id: 'edit-page', label: t('edit.mode'), icon: Pencil, run: () => toggle('page') }] : []),
    ...(aiUsage?.enabled && !archived ? [{ id: 'assistant', label: t('chat.open'), icon: Sparkles, run: () => toggle('assistant') }] : []),
    ...moreItems(more, navigate),
  ];

  return (
    <div className={`dash${shown ? ' has-inspector' : ''}${studio ? ' is-editing' : ' is-reading'}${dash.doc.look?.width === 'fixed' ? ' is-fixed' : ''}${shown === 'share' ? ' shows-share' : ''}`}>
      {!wall && <PaletteActions actions={paletteActions} />}
      {studio && !outlineFolds && outlinePanel}
      <Suspense fallback={null}>
        {sendToMe && <SendToMe name={name} title={dash.doc.title} onClose={() => setSendToMe(false)} />}
        {presenting && <PresentDialog name={name} tabs={tabs.length} onClose={() => setPresenting(false)} />}
      </Suspense>
      <div className="dash-main">
        {wall && <PresentBar title={dash.doc.title} dataAsOf={dataStatus} detail={dataWaited} locale={dash.locale} exit={`/d/${encodeURIComponent(name)}`} />}
        <DashboardHeader
          dash={dash}
          editing={editing}
          studio={studio}
          canUndo={drafts.undoSteps.length > 0}
          canRedo={drafts.redoSteps.length > 0}
          onUndo={drafts.undo}
          onRedo={drafts.redo}
          onToggleEditing={toggleEditing}
          aiEnabled={Boolean(aiUsage?.enabled)}
          shown={shown}
          comments={dash.version.kind !== 'history' && !outside ? (openComments ?? dash.open_comments ?? 0) : undefined}
          onToggle={toggle}
          outside={Boolean(outside)}
          presence={<PresenceBar people={present} changed={changedBy} />}
          titleInView={titleInView}
        >
          <MoreMenu {...more} />
          <PublishPopover
            name={name}
            dash={dash}
            team={team.name}
            assumptions={assumptions.length}
            onPublished={() => {
              setNotice(t('dash.publish.done'));
              go('published');
              // A dashboard never published before opens at the address of its published version already:
              // going there changes nothing, so the page is read again to show what was published.
              reloadDoc();
            }}
            onStale={reloadDraft}
          />
        </DashboardHeader>
        {/* No room for its column: the outline folds under the header, which stays at the top with Done and Publish. */}
        {studio && outlineFolds && outlinePanel}

        <div className="dash-body">
          <p className="print-note">{t('dash.printNote')}</p>
          <DashboardTitle dash={dash} copied={copied} titleRef={setTitleEl} onRead={panels.some((p) => p.id === 'reading') ? () => setPanel('reading') : undefined} />
          <TranslatedNote language={dash.language} preview={previewLang} asWritten={asWritten} onAsWritten={setAsWritten} onStopPreview={() => setPreviewLang(null)} />

          <StatusStrip
            dash={dash}
            editing={editing}
            editStatus={drafts.status}
            selecting={selecting}
            notice={notice}
            assumptions={assumptions.length}
            busy={moreBusy}
            onRestoreArchived={restoreArchived}
            onDelete={() => void deleteForGood()}
            onRestoreVersion={drafts.restore}
            onToDraft={() => go('draft')}
            onStopSelecting={() => setSelecting(false)}
            onDismissNotice={() => setNotice('')}
            onShowAssumptions={() => setPanel('assumptions')}
          />
          <ErrorText>{moreError}</ErrorText>
          {!editing && drafts.status?.kind === 'error' && <ErrorText>{drafts.status.text}</ErrorText>}
          {docError && (
            <ErrorText
              action={
                <button type="button" className="btn btn-small" onClick={reloadDoc} disabled={docLoading}>
                  {t('common.retry')}
                </button>
              }
            >
              {docError}
            </ErrorText>
          )}

          {tabs.length > 0 && (
            <ChoiceGroup kind="tab" className="tabs dash-tabs" label={t('dash.tabs')} value={activeTab} values={tabs.map((x) => x.id)} onChange={address.setTab}>
              {(item) =>
                tabs.map((x) => (
                  <button key={x.id} {...item(x.id)}>
                    {x.label}
                  </button>
                ))
              }
            </ChoiceGroup>
          )}

          <LateNotice data={data} />
          <FilterBar
            filters={filters}
            values={values}
            data={data}
            locale={dash.locale}
            onChange={address.setValues}
            deps={dash.filter_deps}
            sources={dash.doc.data}
            status={dataStatus}
            statusDetail={dataWaited}
            loading={loading}
            onRefresh={refresh}
            onCsv={download}
            onAllRows={(source) => {
              if (!own(dash.doc.data, source)) return;
              // Every row, written as the server reads it: the browser saves it as it comes.
              const params = dataParams();
              params.set('all', '1');
              streamFile(dataPaths(dashboardBase(name)).csv(source, params));
            }}
            onPdf={() => void pdf()}
            pdfBusy={printing}
            onImage={
              outside
                ? undefined
                : () => {
                    setSnapshotting(true);
                    tellFrame({ type: 'snapshot' });
                  }
            }
            imageBusy={snapshotting}
            onSubscribe={dash.published && dash.version.kind === 'published' ? () => setSendToMe(true) : undefined}
            views={
              (dash.doc.filters ?? []).length > 0 ? (
                <ViewsMenu
                  name={name}
                  current={(() => {
                    const url = toParams(values);
                    if (activeTab && activeTab !== tabs[0]?.id) url.set('tab', activeTab);
                    return url.toString();
                  })()}
                  canShare={dash.can_edit}
                  onApply={(choice) => {
                    address.setValues(choice.values);
                    // A view saved on the first tab names none: it opens the first tab.
                    address.setTab(choice.tab ?? '');
                  }}
                />
              ) : undefined
            }
          />

          <ErrorText>{error}</ErrorText>
          {frameError && <ErrorText>{t('dash.frameError', { message: frameError })}</ErrorText>}
          {/* The ask bar floats over the dashboard but comes after all of it for the keys: a way past it, shown on focus. */}
          {canAsk && !studio && !shown && !editing && !selecting && (
            <button type="button" className="skip-link" onClick={() => askDock.current?.querySelector<HTMLButtonElement>('.ask-bar')?.focus()}>
              {t('dash.skipToAsk')}
            </button>
          )}
          <div className={frameWrapClass(loading || docLoading, Boolean(data))} aria-busy={loading || docLoading}>
            {/* New data over the old: a line moves along the top (the bar above says it in words). */}
            {(loading || docLoading) && data && (
              <div className="frame-progress" aria-hidden="true">
                <span />
              </div>
            )}
            {outside ? (
              <PageFrame page={outside} state={pageState} onRequest={onFrameRequest} />
            ) : (
              <DashboardFrame
              // A new script of the team's own components needs a new frame: its policy names the script's hash.
              key={`${dash.frame_plugins.join(',')}|${dash.frame_components?.sha256 ?? ''}`}
              plugins={dash.frame_plugins}
              components={dash.frame_components}
              payload={payload}
              onRequest={onFrameRequest}
              onFocus={scrollToChange}
              selecting={selecting}
              selected={selection !== null}
              editing={editing && dash.version.kind === 'draft'}
              others={othersEditing}
              command={frameCommand}
              onError={setFrameError}
              onDataEdit={dash.can_change_data ? saveDataEdit : undefined}
              selection={{
                select: (s) => {
                  setSelection(s);
                  setSelecting(false);
                  setPanel((p) => (p === 'assistant' ? p : 'selection'));
                },
                cleared: () => setSelection(null),
                stopped: () => setSelecting(false),
                // Only while the person edits the draft: the frame cannot start edits on its own.
                edit: (e, rev) => {
                  if (editing && dash.version.kind === 'draft' && dash.can_edit) drafts.applyEdit(e, rev);
                },
                key: (k) => {
                  if (dash.can_edit && drafts.keysActive) (k === 'undo' ? drafts.undo : drafts.redo)();
                },
                pick: (block) => {
                  if (studio && outline.some((b) => b.name === block)) pick(block, studioSheet);
                },
              }}
              onSnapshot={(url, reason) => {
                setSnapshotting(false);
                if (url) downloadDataUrl(url, exportName(name, 'png'));
                else setError(reason || t('dash.export.imageFailed'));
              }}
            />
            )}
          </div>
          {drill && (
            <DrillPanel
              base={dashboardBase(name)}
              formats={installationExtras().formats}
              request={drill}
              label={own(dash.doc.drill, drill.name)?.label ?? drill.name}
              params={dataParams()}
              locale={dash.locale}
              lang={dash.language?.translated}
              onClose={() => setDrill(null)}
            />
          )}
        </div>
        {canAsk && !studio && !shown && !editing && !selecting && (
          <div ref={dockRef} className={`ask-dock${askTucked ? ' is-tucked' : ''}`}>
            <button type="button" className="ask-bar" onClick={() => setPanel('assistant')} title={`${t('dash.ask')} (${shortcutLabel('j')})`} aria-keyshortcuts="Control+J Meta+J">
              <Icon icon={Sparkles} />
              <span className="ask-bar-text">{t('dash.ask')}</span>
              <span className="kbd ask-bar-kbd" aria-hidden="true">
                {shortcutLabel('j')}
              </span>
            </button>
          </div>
        )}
      </div>

      <Inspector
        panels={panels}
        shown={shown}
        studio={studio}
        onShow={setPanel}
        chat={
          chatAlive && aiUsage?.enabled ? (
            <Suspense fallback={<p className="muted small chat-loading">{t('app.loading')}</p>}>
            <ChatPanel
              embedded
              draft={draft}
              dashboard={name}
              conversation={chatId}
              usage={aiUsage}
              context={chatContext}
              locale={dash.locale}
              selection={selection ? selectionLabel(selection) : null}
              onClearSelection={clearSelection}
              onChange={record}
              onShow={reveal}
              onConversation={setChatOn}
              onNew={() => setChatOn(null)}
            />
            </Suspense>
          ) : null
        }
      >
        <Suspense fallback={<PanelLoading />}>{body}</Suspense>
      </Inspector>
    </div>
  );
}
