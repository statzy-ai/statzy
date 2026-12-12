import { Fragment, useEffect, useState } from 'react';
import { AppWindow, Archive, Check, CopyPlus, Ellipsis, Eye, FileArchive, FolderInput, History, Languages, Link as LinkIcon, MessageSquare, MousePointerClick, Share2, MonitorPlay } from 'lucide-react';
import { api, type Dashboard } from '../../api';
import { t } from '../../i18n';
import { useNavigate, type Navigate } from '../../router';
import { Icon, Popover } from '../../ui';
import type { PaletteAction } from '../../palette-actions';

/** What the dashboard's "More" menu is told: what it can do, and what to do. */
export interface MoreMenuProps {
  dash: Dashboard;
  /** A housekeeping action is running: its items wait. */
  busy: boolean;
  /** Selecting a part of the page; left out where there is nothing to select (a page made outside the platform). */
  onSelect?: (() => void) | undefined;
  onHistory: () => void;
  /** Its texts in other languages, for those who may change it. */
  onLanguages?: (() => void) | undefined;
  /** Goes to the other version: the draft from the published one, the published one from the draft or an earlier one. */
  onSwitch: () => void;
  onCopyLink: () => void;
  onDuplicate: () => void;
  onMove: (area: string | null) => void;
  onArchive: () => void;
  /** Comments and Share, when the header has no room for their buttons (styles.css shows them only then). */
  onComments?: (() => void) | undefined;
  onShare?: (() => void) | undefined;
  /** Opens how to put the published dashboard on a wall screen. */
  onPresent?: (() => void) | undefined;
  /** Downloads this version as files (a zip), for those who may change it. */
  onDownloadFiles?: (() => void) | undefined;
}

/** An item of the menu, which the search (Ctrl+K) offers too; items of a group sit between lines. */
export interface MoreItem extends PaletteAction {
  group: number;
  /** Shown in the menu only when the header has no room for its own button. */
  narrow?: boolean;
  title?: string;
}

/**
 * The menu's items, but moving it to an area (a list of its own): one list for
 * the menu and the search, so they cannot differ.
 */
export function moreItems(props: MoreMenuProps, navigate: Navigate): MoreItem[] {
  const { dash, busy } = props;
  const showSwitch = dash.published && dash.can_edit && (dash.unpublished_changes || dash.version.kind === 'history');
  const items: (MoreItem | false | undefined)[] = [
    props.onComments && { id: 'comments', group: 1, narrow: true, label: t('cm.title'), icon: MessageSquare, run: props.onComments },
    props.onShare && { id: 'share', group: 1, narrow: true, label: t('share.button'), icon: Share2, run: props.onShare },
    props.onPresent && { id: 'present', group: 1, label: t('present.menu'), icon: MonitorPlay, run: props.onPresent },
    props.onSelect && { id: 'select', group: 1, label: t('sel.start'), icon: MousePointerClick, run: props.onSelect },
    dash.can_edit && { id: 'history', group: 1, label: t('hist.title'), icon: History, run: props.onHistory },
    props.onLanguages && { id: 'languages', group: 1, label: t('texts.title'), icon: Languages, run: props.onLanguages },
    showSwitch && { id: 'switch', group: 1, label: dash.version.kind === 'published' ? t('dash.viewDraft') : t('dash.viewPublished'), icon: Eye, run: props.onSwitch },
    { id: 'copy-link', group: 2, label: t('dash.copyLink'), icon: LinkIcon, run: props.onCopyLink },
    // The same view, with its filters, in a tab of its own: to compare, or to keep one while changing the other.
    { id: 'another-tab', group: 2, label: t('tabs.openAnother'), icon: AppWindow, run: () => navigate(location.pathname + location.search, { tab: 'focus' }) },
    props.onDownloadFiles && { id: 'download-files', group: 2, label: t('dash.bundle.download'), icon: FileArchive, title: t('dash.bundle.hint'), disabled: busy, run: props.onDownloadFiles },
    !dash.archived && { id: 'duplicate', group: 3, label: t('dash.duplicate'), icon: CopyPlus, title: t('dash.duplicate.hint'), disabled: busy, run: props.onDuplicate },
    !dash.archived && (dash.can_edit || dash.can_manage) && { id: 'archive', group: 4, label: t('dash.archive'), icon: Archive, disabled: busy, run: props.onArchive },
  ];
  return items.filter((x): x is MoreItem => Boolean(x));
}

/**
 * The dashboard's "More" menu: select part of it, its versions, its languages, the other
 * version (draft or published), its link, another tab with the same view, and
 * the housekeeping: duplicate it, move it to an area, archive it.
 */
export function MoreMenu(props: MoreMenuProps) {
  const { dash, busy } = props;
  const navigate = useNavigate();
  // The areas a dashboard can move to.
  const [areas, setAreas] = useState<{ id: string; name: string }[] | null>(null);
  useEffect(() => {
    if (dash.can_edit && areas === null) api.areas().then((r) => setAreas(r.areas), () => setAreas([]));
  }, [dash.can_edit, areas]);
  const here = dash.area?.id ?? '';
  const items = moreItems(props, navigate);

  return (
    <Popover className="btn btn-icon" title={t('dash.more')} label={<Icon icon={Ellipsis} />}>
      {(close) => (
        <>
          {items.map((item, i) => (
            <Fragment key={item.id}>
              {i > 0 && items[i - 1]!.group !== item.group && <hr className="menu-sep" />}
              <button
                type="button"
                role="menuitem"
                className={`menu-item${item.narrow ? ' more-narrow' : ''}`}
                disabled={item.disabled}
                title={item.title}
                onClick={() => {
                  close();
                  item.run();
                }}
              >
                <Icon icon={item.icon} />
                <span>{item.label}</span>
              </button>
              {/* A team without areas has nowhere to move a dashboard: no lone "No area" to pick. */}
              {item.id === 'duplicate' && dash.can_edit && areas !== null && areas.length > 0 && (
                <>
                  <p className="menu-label">
                    <Icon icon={FolderInput} />
                    {t('dash.moveTo')}
                  </p>
                  {[{ id: '', name: t('dash.move.none') }, ...areas].map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={here === a.id}
                      className="menu-item sub"
                      disabled={busy}
                      onClick={() => {
                        close();
                        if (here !== a.id) props.onMove(a.id || null);
                      }}
                    >
                      <span className="ellipsis">{a.name}</span>
                      {here === a.id && <Icon icon={Check} />}
                    </button>
                  ))}
                </>
              )}
            </Fragment>
          ))}
        </>
      )}
    </Popover>
  );
}
