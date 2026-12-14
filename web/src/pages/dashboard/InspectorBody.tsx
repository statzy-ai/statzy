import type { ComponentSpec, CreatedLink, Dashboard, DesignChoices, FrameSelection, Me } from '../../api';
import { t, type Language } from '../../i18n';
import { LookPicker } from '../LookPicker';
import { SelectionCard } from '../SelectionCard';
import { ComponentControls, contextOf } from './ComponentControls';
import { AssumptionsBody, BlockProperties, InspectorEmpty, type Panel } from './Inspector';
import { LanguagesPanel } from './LanguagesPanel';
import type { OutlineBlock } from './outline';
import { AccessPanel, CommentsPanel, CopyLook, HistoryPanel, PagePanel, ReadsPanel, SchedulePanel, SharePanel, TeamSharePanel, TemplatePanel } from './panels';
import type { PageData } from './payload';
import { ReadingPanel } from './ReadingPanel';
import { SectionJump } from './SectionJump';
import type { useDraftHistory } from './useDraftHistory';

/**
 * The body of the dashboard's side panel open: the selection, sharing, versions, the block picked or the look in the
 * studio, how to read it, comments, the page made outside, languages or the assumptions. The assistant has its own
 * place, kept alive behind the others.
 */
export function InspectorBody(props: {
  shown: Panel | null;
  name: string;
  dash: Dashboard;
  data: PageData | null;
  me: Me;
  team: Me['teams'][number];
  theme: 'light' | 'dark';
  aiEnabled: boolean;
  drafts: ReturnType<typeof useDraftHistory>;
  /** The selection on screen, and what to do with it. */
  selection: FrameSelection | null;
  selecting: boolean;
  startSelecting: () => void;
  clearSelection: () => void;
  /** Widens the selection to a parent of what was picked. */
  selectPath: (depth: number) => void;
  openPanel: (panel: Panel) => void;
  /** Opens the assistant with a request ready to finish and send. */
  prepare: (text: string, mode?: 'build' | 'analysis') => void;
  /** Reads the data again: a day noted on the calendar shows at once. */
  reread: () => void;
  reloadDoc: () => void;
  reloadDraft: () => void;
  setNotice: (text: string) => void;
  /** A share link just made, shown once until dismissed. */
  sharedLink: CreatedLink | null;
  setSharedLink: (link: CreatedLink | null) => void;
  viewVersion: (n: number, latest: boolean) => void;
  /** The studio: the blocks of the tab on screen, the one picked, and what its components and the look can be. */
  pageBlocks: OutlineBlock[];
  pickedBlock: OutlineBlock | null;
  componentSpecs: { specs: ComponentSpec[] | null; failed: boolean };
  designChoices: DesignChoices | null;
  /** Every block of the page, for comments. */
  outline: OutlineBlock[];
  draftEditable: boolean;
  /** Comments: a block to start a thread on, a thread a link names, and the count of those still open. */
  commentOn: string | null;
  setCommentOn: (block: string | null) => void;
  commentFocus: string | null;
  onOpenComments: (n: number) => void;
  /** The draft previewed in a language from the Languages panel. */
  previewLang: Language | null;
  onPreview: (lang: Language | null) => void;
  assumptions: NonNullable<Dashboard['doc']['assumptions']>;
}) {
  const { shown, name, dash, drafts, selection, pickedBlock } = props;
  const archived = dash.archived;
  const outside = dash.page ?? null;
  const tabs = dash.doc.tabs ?? [];
  if (shown === 'selection') {
    return selection ? (
      <SelectionCard
        embedded
        selection={selection}
        dashboard={dash}
        data={props.data}
        canAsk={props.aiEnabled}
        onAsk={() => props.openPanel('assistant')}
        // A question about the data, not a change to the page.
        onExplain={(question) => props.prepare(question, 'analysis')}
        // Editors and leads note on the team's calendar what happened on a day of a chart; it shows at once.
        onNoteDay={props.team.role !== 'viewer' && !outside ? props.reread : undefined}
        onComment={
          dash.version.kind !== 'history'
            ? () => {
                props.setCommentOn(selection.block);
                props.openPanel('comments');
              }
            : undefined
        }
        onClear={props.clearSelection}
        onPath={props.selectPath}
        onSelectAnother={props.startSelecting}
      />
    ) : (
      <InspectorEmpty>
        <p>{t('sel.empty')}</p>
        <button type="button" className="btn" onClick={props.startSelecting} disabled={props.selecting}>
          {t('sel.start')}
        </button>
      </InspectorEmpty>
    );
  }
  if (shown === 'share' && archived) {
    // Archived: its links are closed until it is restored, and open again then; they can be revoked meanwhile.
    return <SharePanel name={name} title={dash.doc.title} filters={[]} published={dash.published} archived created={null} onCreated={props.setSharedLink} onDismiss={() => props.setSharedLink(null)} />;
  }
  if (shown === 'share') {
    return (
      <SectionJump>
        {/* By how often each is used: a link to send first, then who sees it, emails, other teams, the team's templates. */}
        <SharePanel
          name={name}
          title={dash.doc.title}
          filters={(dash.doc.filters ?? []).map((f) => f.name)}
          published={dash.published}
          created={props.sharedLink}
          onCreated={props.setSharedLink}
          onDismiss={() => props.setSharedLink(null)}
        />
        {dash.can_share && <AccessPanel name={name} readFor={`${dash.published_version ?? ''}:${dash.visibility}`} onChanged={props.reloadDoc} />}
        {dash.can_edit && <ReadsPanel name={name} />}
        <SchedulePanel name={name} published={dash.published} audience={`${dash.published_version ?? ''}:${dash.visibility}`} me={props.me.user.email} />
        {dash.can_share && <TeamSharePanel name={name} published={dash.published} visibility={dash.visibility} />}
        {dash.can_share && <TemplatePanel dash={dash} onChanged={props.reloadDoc} />}
      </SectionJump>
    );
  }
  if (shown === 'versions') {
    return <HistoryPanel name={name} shown={dash.version.number} reloadKey={dash.draft_version} busy={drafts.busy} onView={props.viewVersion} onRestore={drafts.restore} />;
  }
  if (shown === 'block') {
    return pickedBlock ? (
      <BlockProperties
        block={pickedBlock}
        index={props.pageBlocks.indexOf(pickedBlock)}
        blocks={props.pageBlocks}
        busy={drafts.busy}
        canAsk={props.aiEnabled}
        onEdit={drafts.applyEdit}
        onAsk={() => props.prepare(t('studio.askPrefix', { block: pickedBlock.label }))}
      >
        <ComponentControls
          block={pickedBlock.name}
          frameHtml={dash.frame_html}
          specs={props.componentSpecs.specs}
          failed={props.componentSpecs.failed}
          context={{ ...contextOf(dash.doc, props.data), dashboard: name, assets: dash.assets }}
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
  }
  if (shown === 'look') {
    return (
      <>
        <p className="muted small">{t('look.title')}</p>
        <LookPicker
          look={dash.doc.look ?? {}}
          onChange={(look) => drafts.applyEdit({ op: 'look', look })}
          theme={props.theme}
          designs={props.designChoices}
          preview={false}
          disabled={drafts.busy}
        />
        <CopyLook current={name} disabled={drafts.busy} onCopy={(look) => drafts.applyEdit({ op: 'look', look })} />
      </>
    );
  }
  if (shown === 'reading') {
    return (
      <ReadingPanel
        description={dash.doc.description}
        frameHtml={dash.frame_html}
        tabs={tabs}
        canEdit={props.draftEditable}
        onDraftElsewhere={dash.can_edit && !archived && dash.version.kind !== 'draft'}
        busy={drafts.busy}
        error={drafts.status?.kind === 'error' ? drafts.status.text : undefined}
        onEdit={(edit) => drafts.applyEdit(edit, dash.version.number)}
      />
    );
  }
  if (shown === 'comments') {
    return (
      <CommentsPanel
        name={name}
        blocks={props.outline.map((b) => ({ name: b.name, label: b.label }))}
        startOn={props.commentOn}
        onStarted={() => props.setCommentOn(null)}
        focus={props.commentFocus}
        onOpenCount={props.onOpenComments}
        readOnly={archived}
      />
    );
  }
  if (shown === 'page') {
    return (
      <PagePanel
        dash={dash}
        onUploaded={(saved) => {
          props.setNotice(saved.status === 'unchanged' ? t('page.unchanged') : t('page.uploaded', { n: saved.version }));
          props.reloadDraft();
        }}
        onAllowed={props.reloadDoc}
      />
    );
  }
  if (shown === 'languages') {
    return <LanguagesPanel name={name} draftVersion={dash.draft_version} busy={drafts.busy} canTranslate={props.aiEnabled} preview={props.previewLang} onPreview={props.onPreview} onSaved={props.reloadDraft} />;
  }
  if (shown === 'assumptions') {
    return <AssumptionsBody assumptions={props.assumptions} busy={drafts.busy} onChecked={(keep) => drafts.applyEdit({ op: 'assumptions', keep })} />;
  }
  return null;
}
