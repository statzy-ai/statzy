import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, useId } from 'react';
import {
  chat,
  ApiError,
  errorText,
  StreamInterrupted,
  type AiUsage,
  type ChatChange,
  type ChatContext,
  type ChatEvent,
  type ChatItem,
  type Conversation,
  type ConversationMode,
  type ConversationUsage,
  type Mention,
  type Mentionables,
  type ModelChoices,
  type SavedQuestion,
} from '../api';
import { CONTEXT_SUMMARY_AT, CONTEXT_TRIM_AT, TURN_ENDINGS } from '../../../src/shared/chat';
import { ModelPicker } from './chat/ModelPicker';
import { AnalysisAnswer, AnswerActions, EvidenceChip, EvidenceDialog, VisualCard } from './AnalysisAnswer';
import { applyItems, localized, nextCursor, unitsOf, type LiveItem } from './chat/events';
import { StepMark, toolLabel } from './chat/steps';

// Where the steps are named and marked; kept importable from here.
export { StepMark, TOOL_KEYS, toolLabel } from './chat/steps';
import { PlanCard, ProposalList } from './PlanCard';
import { ActionCard } from './ActionCard';
import { currentLanguage, plural, t, useLanguage, type MessageKey } from '../i18n';
import { useNavigate } from '../router';
import { hueStyle } from '../shell';
import { useTabBusy, useTabTitle } from '../tabs';
import { plainText } from '../../../src/shared/markdown';
import { Markdown } from '../Markdown';
import { ArrowDown, ArrowUp, CalendarClock, History, MessageSquarePlus, NotebookPen, Paperclip, ScanSearch, Sparkles, Square, Star, TriangleAlert, Users, X } from 'lucide-react';
import { ErrorText, formatDate, formatUsd, Icon, Popover } from '../ui';
import { AssistantNotes } from './chat/AssistantNotes';
import { ConversationList } from './chat/ConversationList';
import { AttachmentTray, useAttachments } from './chat/attachments';
import { ACCEPTED_FILES, MAX_MESSAGE_CHARS } from '../../../src/shared/limits';
import { draftChatHref, pageChatHref } from './chat/links';
import { commandOptions, ComposerMenu, mentionOptions, mentionsIn, menuTrigger, type Command, type MenuOption } from './chat/composer';
import { Segmented } from '../choices';

/** How often a conversation whose answer runs in another server process is read again. */
const ELSEWHERE_POLL_MS = 3_000;
/** Reads of it in a row that may fail before the panel stops waiting and says why. */
const ELSEWHERE_MISSES = 5;
/**
 * Beside a dashboard, its latest conversation opens by itself while it is this recent (the model's prompt
 * cache lasts about an hour); an older one is offered to continue, and a new question starts afresh.
 */
const RECENT_MS = 60 * 60 * 1000;

/**
 * The assistant: a conversation next to a dashboard (or on its own page, to
 * start a new one). Changes it saves are drafts; each can be undone here.
 */


export interface ChatPanelProps {
  /** The dashboard on screen; absent when starting a new dashboard. */
  dashboard?: string | undefined;
  /** Where the person is, read when a message is sent. */
  context: () => ChatContext;
  /** A conversation to open (from a link). */
  conversation?: string | null | undefined;
  usage: AiUsage | null;
  /** The assistant saved or undid a draft. */
  onChange?: ((change: ChatChange & { undone?: boolean }) => void) | undefined;
  /** Shows a change of the dashboard on screen. */
  onShow?: ((change: ChatChange) => void) | undefined;
  /** analysis: the page of the analysis assistant; its conversations only. Otherwise new ones can be either. */
  mode?: ConversationMode | undefined;
  /** Number and date format for tables and charts in answers. */
  locale?: string | undefined;
  /** A short name of what is selected in the dashboard: the message will be about it. */
  selection?: string | null | undefined;
  onClearSelection?: (() => void) | undefined;
  onClose?: (() => void) | undefined;
  /** Inside a panel that already names it: no title of its own. */
  embedded?: boolean | undefined;
  /** Opens a piece of evidence somewhere else (a side panel) instead of a dialog. */
  onEvidence?: ((conversation: string, id: string) => void) | undefined;
  /** The page lists the conversations itself. */
  hideHistory?: boolean | undefined;
  /**
   * A turn of a conversation ended (its first included, so a new one is known once it has an answer), a copy of it
   * was made, or (beside a dashboard) another one was opened from the list or with "continue".
   */
  onConversation?: ((id: string) => void) | undefined;
  /** A new conversation was started, with nothing in it yet. */
  onNew?: (() => void) | undefined;
  /** A request prepared elsewhere (the studio's palette), put in the box to finish and send; once per seq. */
  /** Text to put in the box (a new seq puts it again); a question starts a new conversation as one (analysis). */
  draft?: { seq: number; text: string; mode?: 'build' | 'analysis' | undefined } | null | undefined;
  /** Questions the team's leads offer to start from, shown before anything is asked. */
  references?: { question: string; owner: string }[] | undefined;
  /** A conversation was read: who it belongs to, whether it is shared, its question. */
  onLoaded?: ((conversation: Conversation) => void) | undefined;
}

const NO_REFERENCES: { question: string; owner: string }[] = [];

/** An answer's first sentence, without its Markdown marks: what is said aloud when it ends. */
export function firstSentence(text: string): string {
  const line =
    text
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('|') && !l.startsWith('```') && !/^[-*_]{3,}$/.test(l)) ?? '';
  const words = plainText(line.replace(/^(#{1,6}|[-*+]|\d+[.)]|>)\s+/, ''));
  const end = /[.!?](\s|$)/.exec(words);
  const sentence = end ? words.slice(0, end.index + 1) : words;
  return sentence.length > 240 ? `${sentence.slice(0, 239)}…` : sentence;
}

/** How the last answer of the log ended, for a screen reader: a stop, an error, or what it said and noticed. */
export function endingOf(items: LiveItem[]): { said: string; alarm: string } {
  const turn = items.reduce((m, it) => Math.max(m, it.turn), 0);
  const last = items.filter((it) => it.turn === turn);
  const error = last.find((it): it is Extract<LiveItem, { kind: 'error' }> => it.kind === 'error');
  if (error) return { said: '', alarm: error.message };
  if (last.some((it) => it.kind === 'notice' && it.code === 'stopped')) return { said: t('chat.say.stopped'), alarm: '' };
  const analysis = last.find((it): it is Extract<LiveItem, { kind: 'analysis' }> => it.kind === 'analysis');
  const text = analysis
    ? analysis.answer.conclusion
    : last
        .filter((it): it is Extract<LiveItem, { kind: 'text' }> => it.kind === 'text')
        .map((it) => it.text)
        .join('\n\n');
  const notices = last.filter((it): it is Extract<LiveItem, { kind: 'notice' }> => it.kind === 'notice').map((it) => it.message);
  const sentence = firstSentence(text);
  return { said: [sentence ? t('chat.say.answered', { text: sentence }) : t('chat.say.done'), ...notices].join(' '), alarm: '' };
}


/** What the assistant saw when it looked at a dashboard: small pictures, each opening full size in a new tab. */
function Pictures({ conversation, images }: { conversation: string; images: string[] }) {
  return (
    <span className="chat-pictures">
      {images.map((file, i) => {
        const url = chat.pictureUrl(conversation, file);
        const label = t('chat.picture', { n: i + 1, total: images.length });
        return (
          <a key={file} href={url} target="_blank" rel="noopener noreferrer" title={label} aria-label={label}>
            <img src={url} alt="" loading="lazy" />
          </a>
        );
      })}
    </span>
  );
}

function BlockChips({ change }: { change: ChatChange }) {
  const chips = [
    ...change.blocks.added.map((b) => ({ b, kind: 'added', label: t('chat.change.added') })),
    ...change.blocks.changed.map((b) => ({ b, kind: 'changed', label: t('chat.change.changed') })),
    ...change.blocks.removed.map((b) => ({ b, kind: 'removed', label: t('chat.change.removed') })),
  ];
  return (
    <div className="chat-change-blocks">
      {chips.map((c) => (
        <span key={`${c.kind}:${c.b}`} className={`block-chip ${c.kind}`} title={c.label}>
          <span className="sr-only">{c.label}: </span>
          {c.b}
        </span>
      ))}
      {change.blocks.moved && <span className="block-chip">{t('chat.change.moved')}</span>}
      {change.blocks.settings && <span className="block-chip">{t('chat.change.settings')}</span>}
      {change.blocks.look && <span className="block-chip">{t('chat.change.look')}</span>}
      {change.blocks.texts && <span className="block-chip">{t('chat.change.texts')}</span>}
    </div>
  );
}

/** How close to the end of the log (px) still counts as reading the end: new text then keeps it in view. */
const STICK = 48;

interface LogProps {
  items: LiveItem[];
  loading: boolean;
  running: boolean;
  conv: string | null;
  analysis: boolean;
  dashboard: string | undefined;
  locale: string | undefined;
  tab: string | undefined;
  suggestions: MessageKey[];
  /** The team's reference questions, offered before anything is asked. */
  references: { question: string; owner: string }[];
  /** The person's own saved questions of this kind of conversation, offered before anything is asked. */
  savedQuestions: SavedQuestion[];
  /** The words of the person's saved questions: a message of theirs with them shows a filled star. */
  saved: ReadonlySet<string>;
  /** Keeps a question of the person's, or lets it go; absent where they cannot (someone else's conversation). */
  onSave?: ((text: string) => void) | undefined;
  /** Someone else's investigation, shared with the team: read only. */
  readOnly: boolean;
  hasShow: boolean;
  onSuggest: (text: string) => void;
  /** In one's own analysis: branch before a turn, to change its question (again: false) or ask it again. */
  onBranch?: ((turn: number, text: string, again: boolean) => void) | undefined;
  onEvidence: (id: string) => void;
  onUndo: (item: Extract<ChatItem, { kind: 'change' }>) => void;
  onShow: (change: ChatChange) => void;
  onPinned: (change: ChatChange) => void;
  onOpen: (url: string) => void;
  /** Beside a dashboard, with nothing open: its last conversation, older than an hour, offered to continue. */
  last?: { title: string; onContinue: () => void } | undefined;
}

/**
 * The conversation so far. Apart from the box where the person types, so typing
 * does not draw the log again; each message draws again only when it changes.
 */
const ChatLog = memo(function ChatLog(props: LogProps) {
  // Kept from drawing again (memo): a new language draws it again all the same.
  useLanguage();
  const { items, running, conv, analysis } = props;
  const units = unitsOf(items);
  // Under the last text of each finished answer: copy it, or save it.
  const finalText = new Map<number, number>();
  // The first text of each answer says, to a screen reader, who speaks.
  const firstText = new Map<number, number>();
  units.forEach((unit, u) => {
    if (unit.kind !== 'steps' && unit.item.kind === 'text') {
      finalText.set(unit.item.turn, u);
      if (!firstText.has(unit.item.turn)) firstText.set(unit.item.turn, u);
    }
  });
  const speaker = (turn: number, u: number) => firstText.get(turn) === u && <span className="sr-only">{t('chat.speaker.assistant')} </span>;
  const lastTurn = items.reduce((m, it) => Math.max(m, it.turn), 0);
  const answerOf = (turn: number) =>
    items
      .filter((it): it is Extract<LiveItem, { kind: 'text' }> => it.kind === 'text' && it.turn === turn)
      .map((it) => it.text)
      .join('\n\n');
  const questionOf = (turn: number) => items.find((it): it is Extract<LiveItem, { kind: 'user' }> => it.kind === 'user' && it.turn === turn)?.text ?? '';
  return (
    <>
      {props.loading && <p className="muted small">{t('app.loading')}</p>}
      {!props.loading && items.length === 0 && (
        <div className="chat-empty">
          {analysis && (
            <>
              <span className="chat-empty-ico" style={hueStyle('var(--hue-analysis)')} aria-hidden="true">
                <Icon icon={ScanSearch} />
              </span>
              <h2 className="chat-empty-title">{t('ana.empty.title')}</h2>
            </>
          )}
          <p>{t(analysis ? 'ana.empty' : props.dashboard ? 'chat.empty.dashboard' : 'chat.empty.new')}</p>
          {props.last && (
            <button type="button" className="btn btn-small" onClick={props.last.onContinue}>
              {t('chat.continueLast', { title: props.last.title })}
            </button>
          )}
          {props.references.length > 0 && (
            <div className="stack-tight chat-references">
              <span className="muted small">{t('ana.references')}</span>
              {props.references.map((r) => (
                <button key={r.question} type="button" className="chat-suggest" onClick={() => props.onSuggest(r.question)}>
                  <Icon icon={Star} />
                  <span>{r.question}</span>
                </button>
              ))}
            </div>
          )}
          {props.savedQuestions.length > 0 && (
            <div className="stack-tight chat-references">
              <span className="muted small">{t('chat.saved.title')}</span>
              {props.savedQuestions.map((q) => (
                <span key={q.id} className="chat-saved-row">
                  <button type="button" className="chat-suggest" onClick={() => props.onSuggest(q.text)}>
                    <Icon icon={Star} />
                    <span>{q.text}</span>
                  </button>
                  {props.onSave && (
                    <button type="button" className="btn btn-icon btn-small btn-ghost" aria-label={t('chat.saved.remove', { question: q.text.slice(0, 60) })} onClick={() => props.onSave!(q.text)}>
                      <Icon icon={X} />
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}
          <div className="stack">
            {props.suggestions.map((key) => (
              <button key={key} type="button" className="chat-suggest" onClick={() => props.onSuggest(t(key))}>
                <Icon icon={Sparkles} />
                <span>{t(key)}</span>
              </button>
            ))}
          </div>
          <p className="small">{t(analysis ? 'ana.readOnly' : 'chat.drafts')}</p>
        </div>
      )}
      {units.map((unit, u) => {
        if (unit.kind === 'steps') {
          const live = running && u === units.length - 1;
          const tools = unit.entries.filter((e): e is Extract<LiveItem, { kind: 'tool' }> => e.kind === 'tool');
          const failed = tools.some((e) => e.ok === false);
          const n = tools.length;
          return (
            <details key={unit.key} className="chat-steps" open={live}>
              <summary>
                {live ? <StepMark ok={null} running /> : <StepMark ok={!failed} running={false} />}
                <span>{live ? t('chat.thinking') : n === 0 ? t('chat.steps.notes') : plural(n, 'chat.steps.one', 'chat.steps.other')}</span>
                {!live && failed && <span className="sr-only">{t('chat.tool.failed')}</span>}
              </summary>
              <ol className="chat-step-list">
                {unit.entries.map((e, j) =>
                  e.kind === 'progress' ? (
                    <li key={j} className="chat-progress">
                      {e.text}
                    </li>
                  ) : (
                    <li key={j} className="chat-tool">
                      <StepMark ok={e.ok} running={running && e.ok === null} />
                      <span>{toolLabel(e.name)}</span>
                      {e.evidence && conv && <EvidenceChip id={e.evidence} onOpen={props.onEvidence} />}
                      {e.kept && conv && e.kept.map((id) => <EvidenceChip key={id} id={id} onOpen={props.onEvidence} />)}
                      {e.task && (
                        <span className="chat-tool-task" title={e.task}>
                          {e.task}
                        </span>
                      )}
                      {e.ok === false && <span className="sr-only">{t('chat.tool.failed')}</span>}
                      {e.images && conv && <Pictures conversation={conv} images={e.images} />}
                    </li>
                  ),
                )}
              </ol>
            </details>
          );
        }
        const { item, key: i } = unit;
        switch (item.kind) {
          case 'user':
            return (
              <div
                key={i}
                className="chat-user"
                // When it was asked, and which model answered: on hover.
                title={item.at ? [formatDate(item.at), item.model].filter(Boolean).join(' · ') : undefined}
              >
                <span className="sr-only">{t('chat.speaker.you')} </span>
                {item.about && <span className="chat-about">{t('chat.about', { what: item.about })}</span>}
                {item.text}
                {((props.onBranch && !running) || props.onSave) && (
                  <span className="chat-user-actions">
                    {props.onBranch && !running && (
                      <button type="button" className="btn btn-small btn-ghost chat-user-edit" onClick={() => props.onBranch!(item.turn, item.text, false)}>
                        {t('chat.fork.edit')}
                      </button>
                    )}
                    {props.onSave && (
                      <button
                        type="button"
                        className="btn btn-icon btn-small btn-ghost chat-user-save"
                        aria-pressed={props.saved.has(item.text.trim())}
                        aria-label={t(props.saved.has(item.text.trim()) ? 'chat.saved.unsave' : 'chat.saved.save')}
                        title={t(props.saved.has(item.text.trim()) ? 'chat.saved.unsave' : 'chat.saved.save')}
                        onClick={() => props.onSave!(item.text)}
                      >
                        <Icon icon={Star} />
                      </button>
                    )}
                  </span>
                )}
              </div>
            );
          case 'text':
            return finalText.get(item.turn) === u && !(running && item.turn === lastTurn) ? (
              <Fragment key={i}>
                <div className="chat-text">
                  {speaker(item.turn, u)}
                  <Markdown text={item.text} variant="chat" />
                </div>
                <AnswerActions text={answerOf(item.turn)} name={questionOf(item.turn) || t('chat.title')} />
              </Fragment>
            ) : (
              <div key={i} className="chat-text">
                {speaker(item.turn, u)}
                {/* The last text of a turn being answered is still being written. */}
                <Markdown text={item.text} variant="chat" streaming={running && u === units.length - 1} />
              </div>
            );
          case 'file':
            return (
              <div key={i} className="chat-file">
                {/* A web page is kept as its text, like a spreadsheet: its name tells them apart. */}
                <span className="tag">{t(/\.html?$/i.test(item.name) ? 'chat.file.page' : (`chat.file.${item.file_kind}` as MessageKey))}</span>
                <span>{item.name}</span>
                {item.file_kind === 'image' && item.id && conv && <img className="chat-file-thumb" src={chat.pictureUrl(conv, item.id)} alt={item.name} loading="lazy" />}
              </div>
            );
          case 'plan':
            return <PlanCard key={i} plan={item.plan} compact />;
          case 'proposals':
            return <ProposalList key={i} proposals={item.proposals} />;
          case 'action':
            return <ActionCard key={`${i}:${item.action.status}`} conversation={conv} action={item.action} readOnly={props.readOnly} />;
          case 'progress':
          case 'tool':
            return null;
          case 'analysis':
            return conv ? (
              <Fragment key={i}>
                <AnalysisAnswer
                  answer={item.answer}
                  conversation={conv}
                  locale={props.locale}
                  onEvidence={props.onEvidence}
                  dashboard={props.dashboard}
                  tab={props.tab}
                  onPinned={props.onPinned}
                  turn={item.turn}
                  rating={item.rating}
                  readOnly={props.readOnly}
                  onAsk={props.readOnly ? undefined : props.onSuggest}
                />
                {props.onBranch && !running && item.turn === lastTurn && (
                  <button type="button" className="btn btn-small" onClick={() => props.onBranch!(item.turn, questionOf(item.turn), true)}>
                    {t('chat.fork.again')}
                  </button>
                )}
              </Fragment>
            ) : null;
          case 'visual':
            return conv ? (
              <VisualCard
                key={i}
                conversation={conv}
                visual={item.visual}
                locale={props.locale}
                onEvidence={props.onEvidence}
                dashboard={props.dashboard}
                tab={props.tab}
                onPinned={props.onPinned}
                readOnly={props.readOnly}
              />
            ) : null;
          case 'change':
            return <ChangeCard key={i} item={item} here={props.dashboard === item.dashboard && props.hasShow} conv={conv} running={running} onShow={props.onShow} onUndo={props.onUndo} onOpen={props.onOpen} />;
          case 'notice':
            return (
              // Not a live region of its own: the panel says how the answer ended, notices with it.
              <p key={i} className="chat-notice">
                <Icon icon={TriangleAlert} />
                <span>{item.message}</span>
              </p>
            );
          case 'error':
            return (
              <ErrorText key={i} small quiet>
                {item.message}
              </ErrorText>
            );
        }
      })}
      {running && items.at(-1)?.kind === 'user' && <p className="chat-progress">{t('chat.thinking')}</p>}
    </>
  );
});

/** A draft the assistant saved: the blocks it touched, a way to see it and to undo it. */
const ChangeCard = memo(function ChangeCard(props: {
  item: Extract<ChatItem, { kind: 'change' }>;
  here: boolean;
  conv: string | null;
  running: boolean;
  onShow: (change: ChatChange) => void;
  onUndo: (item: Extract<ChatItem, { kind: 'change' }>) => void;
  onOpen: (url: string) => void;
}) {
  const { item, conv } = props;
  return (
    <div className={`chat-change${item.undone ? ' undone' : ''}`}>
      <div>
        <strong>{item.undone ? t('chat.change.undoneTitle', { title: item.title }) : t('chat.change.title', { title: item.title })}</strong>
        <div className="muted small">{item.from >= 1 ? t('chat.change.versions', { from: item.from, to: item.to }) : t('chat.change.created', { to: item.to })}</div>
      </div>
      {!item.undone && <BlockChips change={item} />}
      {!item.undone && (
        <div className="row">
          {props.here ? (
            <button type="button" className="btn btn-small" onClick={() => props.onShow(item)}>
              {t('chat.change.show')}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-small btn-primary"
              onClick={() => props.onOpen(conv ? draftChatHref(item.dashboard, conv) : `/d/${encodeURIComponent(item.dashboard)}?version=draft`)}
            >
              {t('chat.change.open')}
            </button>
          )}
          {item.undoable && (
            <button type="button" className="btn btn-small btn-ghost" onClick={() => props.onUndo(item)} disabled={props.running}>
              {t('chat.change.undo')}
            </button>
          )}
        </div>
      )}
    </div>
  );
});

export function ChatPanel(props: ChatPanelProps) {
  const uid = useId();
  const navigate = useNavigate();
  const [conversations, setConversations] = useState<{ id: string; title: string; mode: ConversationMode; updated_at: string }[]>([]);
  const [conv, setConv] = useState<string | null>(null);
  /** The open conversation's mode, and the one a new conversation starts in. */
  const [convMode, setConvMode] = useState<ConversationMode>(props.mode ?? 'build');
  const [newMode, setNewMode] = useState<ConversationMode>(props.mode ?? 'build');
  const mode = conv ? convMode : newMode;
  const [evidence, setEvidence] = useState<string | null>(null);
  const [items, setItems] = useState<LiveItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  // The tab shows the assistant at work, and asks to be seen when it ends behind.
  useTabBusy(running);
  // On the assistant's own page, the tab bears the conversation's name (the analysis page names its own).
  useTabTitle(!props.dashboard && props.mode !== 'analysis' ? conversations.find((c) => c.id === conv)?.title : null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  /** Someone else's investigation, shared with the team: who shared it and what it asked. */
  const [shared, setShared] = useState<{ owner: string; question: string } | null>(null);
  const [usage, setUsage] = useState<AiUsage | null>(props.usage);
  /** An answer that did not finish: the message to ask again, or to say continue when something was kept. */
  const [retry, setRetry] = useState<{ text: string; files: { id: string; name: string; kind: 'image' | 'pdf' | 'text' }[]; stored: boolean } | null>(null);
  /** The models the team may choose, and the conversation's choice (null: its task's model). */
  const [choices, setChoices] = useState<ModelChoices | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  /** What the open conversation has cost, and how full it is. */
  const [meter, setMeter] = useState<ConversationUsage | null>(null);
  useEffect(() => {
    chat.models().then(setChoices, () => setChoices(null));
  }, []);
  const abort = useRef<AbortController | null>(null);
  const turn = useRef(0);
  const newBlock = useRef(true);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  /** Where the caret is in the box, and whether the box has the focus: what is typed there may open the menu. */
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  /** What the person may name with @, read the first time they type it; and what they picked from the menu. */
  const [known, setKnown] = useState<Mentionables | null>(null);
  const knownAsked = useRef(false);
  const [picked, setPicked] = useState<Mention[]>([]);
  /** What may be named with @, read once (kept for the panel's life). */
  const readKnown = async () => {
    knownAsked.current = true;
    const read = await chat.mentionables().catch(() => null);
    if (read) setKnown(read);
    return read;
  };
  /** The person's saved questions in this team. */
  const [saved, setSaved] = useState<SavedQuestion[]>([]);
  useEffect(() => {
    chat.savedQuestions().then(
      (r) => setSaved(r.questions),
      () => setSaved([]),
    );
  }, []);
  const [menuAt, setMenuAt] = useState(0);
  /** The @ whose menu was closed with Escape: it stays closed until another is typed. */
  const [dismissed, setDismissed] = useState<number | null>(null);
  /** Where to put the caret once the box shows a pick. */
  const caretAfter = useRef<number | null>(null);
  /**
   * Which load of a conversation is the current one. Opening another conversation, starting a new one
   * or sending a message makes any answer still on its way for an earlier one count for nothing.
   */
  const loadSeq = useRef(0);
  /** The person reads the end of the log: new text keeps it in view. Scrolled up to read, it stays put. */
  const stick = useRef(true);
  // What the page gives changes with every draw of it; the log keeps stable callbacks that call the latest.
  const latest = useRef(props);
  latest.current = props;
  const convRef = useRef(conv);
  convRef.current = conv;
  /** Takes back the files waiting in the tray (set below, once the tray exists). */
  const discardFiles = useRef<() => void>(() => undefined);

  const refreshList = useCallback(async () => {
    // No list of its own on screen (the Analysis page keeps one): nothing to read after each turn.
    if (props.hideHistory) return [];
    const r = await chat.list({ dashboard: props.dashboard, ...(props.mode === 'analysis' ? { mode: 'analysis' as const } : {}) }).catch(() => null);
    const list = r?.conversations ?? [];
    if (r) setConversations(list);
    return list;
  }, [props.dashboard, props.mode, props.hideHistory]);

  /** The conversation's answer runs on in another server process: waiting for it to end. */
  const [elsewhere, setElsewhere] = useState(false);
  /**
   * Follows an answer that was already running when the conversation opened:
   * its events from the start (the turn is drawn again from them), or, when
   * another server process runs it, the conversation read again every few
   * seconds until it ends.
   */
  const resume = useRef<(id: string, mine: number) => void>(() => undefined);
  /**
   * The answer runs in another server process, which this one cannot follow: the conversation is read again every
   * few seconds until it ends there (true, drawn as it is then). False when the panel moved on (another conversation,
   * a stop, closed); the error when it could not be read several times in a row.
   */
  const waitElsewhere = async (id: string, live: () => boolean): Promise<boolean | unknown> => {
    setElsewhere(true);
    let misses = 0;
    for (;;) {
      await new Promise((r) => setTimeout(r, ELSEWHERE_POLL_MS));
      if (!live()) return false;
      try {
        const c = await chat.get(id);
        if (!live()) return false;
        misses = 0;
        if (!c.running) {
          setItems(localized(c.items));
          turn.current = c.items.reduce((m, i) => Math.max(m, i.turn), 0);
          return true;
        }
      } catch (err) {
        if (++misses >= ELSEWHERE_MISSES) return err;
      }
    }
  };
  resume.current = (id: string, mine: number) => {
    const controller = new AbortController();
    abort.current = controller;
    setRunning(true);
    let first = true;
    const current = () => mine === loadSeq.current;
    void chat
      .attach(
        id,
        0,
        (e) => {
          if (!current()) return;
          if (first && e.type === 'turn') {
            first = false;
            // The question and its files stay; what was answered so far comes again in the events.
            setItems((prev) => prev.filter((i) => i.turn < e.turn || i.kind === 'user' || i.kind === 'file'));
          }
          onEvent(e);
        },
        controller.signal,
      )
      .catch(async (err: unknown) => {
        if (controller.signal.aborted || !current()) return;
        if (!(err instanceof ApiError && err.status === 404)) {
          setError(errorText(err));
          return;
        }
        const waited = await waitElsewhere(id, () => current() && !controller.signal.aborted);
        if (waited !== true && waited !== false) setError(errorText(waited));
      })
      .finally(() => {
        if (!current()) return;
        setRunning(false);
        setElsewhere(false);
        abort.current = null;
        void refreshList();
      });
  };

  const open = useCallback(async (id: string) => {
    const mine = ++loadSeq.current;
    // Files waiting for a message belong to the conversation they were uploaded to, not to this one.
    if (id !== convRef.current) discardFiles.current();
    setConv(id);
    setRetry(null);
    setLoading(true);
    setError('');
    stick.current = true;
    try {
      const c = await chat.get(id);
      if (mine !== loadSeq.current) return;
      setConvMode(c.mode);
      setChosen(c.model_id ?? null);
      setMeter(c.usage ?? null);
      setItems(localized(c.items));
      const asked = c.items.find((i) => i.kind === 'user');
      setShared(c.mine === false ? { owner: c.owner ?? '', question: asked && asked.kind === 'user' ? asked.text : c.title } : null);
      latest.current.onLoaded?.(c);
      turn.current = c.items.reduce((m, i) => Math.max(m, i.turn), 0);
      // Still answering (a reload, another tab): follow it.
      if (c.running && c.mine !== false) resume.current(id, mine);
    } catch (err) {
      if (mine === loadSeq.current) setError(errorText(err));
    } finally {
      if (mine === loadSeq.current) setLoading(false);
    }
  }, []);

  // The latest conversation about this dashboard opens by default, unless the person started something meanwhile.
  useEffect(() => {
    let live = true;
    const at = loadSeq.current;
    void refreshList().then((list) => {
      if (!live || loadSeq.current !== at) return;
      // Beside a dashboard its latest conversation, if it is recent; an older one is offered instead (see RECENT_MS).
      const latestOne = props.dashboard ? list[0] : undefined;
      const recent = latestOne && Date.now() - Date.parse(latestOne.updated_at) < RECENT_MS ? latestOne.id : undefined;
      const first = props.conversation ?? recent;
      if (first) void open(first);
    });
    return () => {
      live = false;
      abort.current?.abort();
    };
  }, [props.dashboard, props.conversation, refreshList, open]);

  useEffect(() => setUsage(props.usage), [props.usage]);

  useEffect(() => {
    if (!props.draft) return;
    setText(props.draft.text);
    if (props.draft.mode) setNewMode(props.draft.mode);
    requestAnimationFrame(() => {
      const el = input.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
    // Only a new request (a new seq) fills the box: the analysis page makes its draft object on every draw,
    // and the person may have typed over the text since.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.draft?.seq]);

  // Selecting something is the start of a question about it.
  useEffect(() => {
    if (props.selection) input.current?.focus();
  }, [props.selection]);

  // Before the browser paints: the end stays in view while the person reads it, not while they read further up.
  useLayoutEffect(() => {
    const el = log.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items, loading]);

  /** Scrolled up from the end: while an answer comes, a button goes back to it. */
  const [behind, setBehind] = useState(false);
  const onLogScroll = () => {
    const el = log.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight <= STICK;
    setBehind(!stick.current);
  };
  const toLatest = () => {
    const el = log.current;
    stick.current = true;
    setBehind(false);
    if (el) el.scrollTop = el.scrollHeight;
  };

  /**
   * What a screen reader is told, instead of every piece of a streamed answer: that the assistant answers, then how the
   * answer ended (its first sentence, notices with it, a stop) in a polite region, and an error in an alert one.
   */
  const [said, setSaid] = useState('');
  const [alarm, setAlarm] = useState('');
  const wasRunning = useRef(false);
  useEffect(() => {
    if (running && !wasRunning.current) {
      setSaid(t('chat.say.answering'));
      setAlarm('');
    } else if (!running && wasRunning.current) {
      const ending = endingOf(items);
      setSaid(ending.said);
      setAlarm(ending.alarm);
    }
    wasRunning.current = running;
  }, [running, items]);

  /**
   * The open conversation, or a new one made now (a file attached before the
   * first message needs one): made once, however many ask at the same time.
   */
  const creating = useRef<Promise<string> | null>(null);
  const ensureConversation = useCallback(async (): Promise<string> => {
    if (convRef.current) return convRef.current;
    creating.current ??= chat
      .create(props.dashboard, mode, chosen)
      .then((r) => {
        convRef.current = r.id;
        setConvMode(mode);
        setConv(r.id);
        // On the assistant's own page, a reload comes back to this conversation.
        if (!props.dashboard) navigate(pageChatHref(props.mode === 'analysis' ? 'analysis' : 'assistant', r.id), { silent: true });
        return r.id;
      })
      .finally(() => {
        creating.current = null;
      });
    return creating.current;
  }, [props.dashboard, props.mode, mode, chosen, navigate]);
  const attachments = useAttachments(ensureConversation);
  discardFiles.current = attachments.discard;
  const picker = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const startNew = () => {
    if (running) return;
    attachments.discard();
    setRetry(null);
    setQueued(null);
    loadSeq.current++;
    setConv(null);
    setChosen(null);
    setMeter(null);
    setItems([]);
    setShared(null);
    setError('');
    setLoading(false);
    turn.current = 0;
    props.onNew?.();
    input.current?.focus();
  };

  const onEvent = (e: ChatEvent) => {
    // Where the turn is before this event decides where its text goes (events.ts).
    const before = { turn: turn.current, newBlock: newBlock.current };
    const after = nextCursor(before, e);
    turn.current = after.turn;
    newBlock.current = after.newBlock;
    setItems((prev) => applyItems(prev, before, e));
    if (e.type === 'change') {
      const { type: _type, ...change } = e;
      latest.current.onChange?.(change);
    } else if (e.type === 'usage') {
      setUsage((u) => ({ enabled: true, default_limit: u?.default_limit ?? true, used_usd: e.used_usd, limit_usd: e.limit_usd }));
      if (e.conversation_usd !== undefined) setMeter({ usd: e.conversation_usd, context_tokens: e.context_tokens ?? 0 });
    }
  };

  /** Another model for the conversation's next turns; a new conversation starts with it. */
  const choose = (id: string | null) => {
    setChosen(id);
    if (conv) void chat.setModel(conv, id).catch((err: unknown) => setError(errorText(err)));
  };

  /** One message written while the assistant answers: it goes when the answer ends. */
  const [queued, setQueuedState] = useState<string | null>(null);
  const queuedRef = useRef<string | null>(null);
  const setQueued = (value: string | null) => {
    queuedRef.current = value;
    setQueuedState(value);
  };
  /** The last message sent, brought back with the up arrow in an empty box. */
  const lastSent = useRef('');

  const send = async (message: string, again?: typeof attachments.ready) => {
    const body = message.trim();
    if (!body) return;
    // Written while the assistant answers: it waits for the answer to end. A second one joins it rather than replacing it.
    if (running && !again) {
      setQueued(queuedRef.current ? `${queuedRef.current}\n\n${body}` : body);
      setText('');
      return;
    }
    // While the conversation loads, a message would be drawn and then lost.
    if (running || loading || attachments.busy) return;
    lastSent.current = body;
    // What the message names with @ goes with it (read below); the next one starts with none picked.
    const pickedNow = picked;
    setPicked([]);
    setRetry(null);
    // Whatever was still loading is for an earlier view: this message is what the log shows now.
    loadSeq.current++;
    stick.current = true;
    setError('');
    setRunning(true);
    setText('');
    const controller = new AbortController();
    abort.current = controller;
    let id: string | null = conv;
    // What the message is about goes with it, as the server keeps it: it is shown on this message only.
    const about = props.selection ?? undefined;
    // The turn is the server's next one, as far as this panel knows; the turn the server names (below) is the one it is.
    let bubble: LiveItem = { kind: 'user', turn: turn.current + 1, text: body, ...(about ? { about } : {}) };
    // The files go with the message: shown above it, as the conversation will show them.
    const files = again ?? attachments.ready;
    let attached: LiveItem[] = files.map((f) => ({ kind: 'file', turn: bubble.turn, id: f.id, name: f.name, media_type: '', file_kind: f.kind }));
    const mine = loadSeq.current;
    let heard = false;
    /** The answer ended with an error, a stop or a cut; and whether the turn kept anything. */
    let failed = false;
    let stored = false;
    /** Events seen, to follow the answer again from there when the connection breaks. */
    let seen = 0;
    const handle = (e: ChatEvent) => {
      seen += 1;
      // A turn before that stored nothing: the server gives this one its number again. The message and its files take it.
      if (e.type === 'turn' && e.turn !== bubble.turn) {
        const was = [bubble, ...attached];
        bubble = { ...bubble, turn: e.turn };
        attached = attached.map((a) => ({ ...a, turn: e.turn }));
        const now = [bubble, ...attached];
        setItems((prev) => prev.map((i) => (was.includes(i) ? now[was.indexOf(i)]! : i)));
      }
      if (!heard) attachments.clear(files.map((f) => f.id));
      heard = true;
      // A stop through the server, a limit or a cut ends the turn unfinished, as an error does.
      if (e.type === 'error' || (e.type === 'notice' && TURN_ENDINGS.has(e.code))) failed = true;
      if (e.type === 'done') stored = e.stored ?? true;
      onEvent(e);
    };
    try {
      id = await ensureConversation();
      setItems((prev) => [...prev, ...attached, bubble]);
      newBlock.current = true;
      try {
        // A name typed or brought back in full (a saved question) counts too: the list is read for it if it was not yet.
        const names = known ?? (/(?:^|\s)@[a-z0-9]/i.test(body) ? await readKnown() : null);
        const mentions = mentionsIn(body, pickedNow, names);
        await chat.send(
          id,
          body,
          { ...props.context(), language: currentLanguage(), ...(mentions.length ? { mentions } : {}) },
          handle,
          controller.signal,
          files.map((f) => f.id),
          props.selection ?? undefined,
        );
      } catch (err) {
        // The connection broke while the answer runs on the server: follow it again from the event after the last one seen.
        if (!(err instanceof StreamInterrupted) || !heard || controller.signal.aborted) throw err;
        try {
          await chat.attach(id, seen, handle, controller.signal);
        } catch (lost) {
          // Another server process runs it: the conversation is read until the answer ends there, as on opening it.
          if (!(lost instanceof ApiError && lost.status === 404) || controller.signal.aborted) throw err;
          const conversation = id;
          const waited = await waitElsewhere(conversation, () => mine === loadSeq.current && !controller.signal.aborted);
          if (controller.signal.aborted) throw err;
          if (waited !== true && waited !== false) throw waited;
        }
      }
    } catch (err) {
      failed = true;
      if (controller.signal.aborted) {
        setItems((prev) => [...prev, { kind: 'notice', turn: turn.current, code: 'stopped', message: t('chat.notice.stopped') }]);
      } else {
        // Nothing came back: the message was not taken. It goes back in the box, to send again.
        if (!heard) {
          setItems((prev) => prev.filter((i) => i !== bubble && !attached.includes(i)));
          setText((now) => (now ? now : body));
        }
        setError(errorText(err));
      }
    } finally {
      setRunning(false);
      setElsewhere(false);
      abort.current = null;
      void refreshList();
      if (id) props.onConversation?.(id);
      // Something came back but the answer did not finish: it can be asked again, or continued.
      if (failed && heard) setRetry({ text: body, files, stored });
      // A message written meanwhile goes now; after a failure it goes back in the box instead.
      const waiting = queuedRef.current;
      setQueued(null);
      if (waiting && failed) setText((now) => (now ? now : waiting));
      else if (waiting) setNext(waiting);
    }
  };

  /**
   * The message written meanwhile, sent once the answer ended and the panel was drawn again: by the send of that
   * draw, so with the files in the tray then and the page as it is then, not those of the message before.
   */
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => {
    if (next === null || running || loading || attachments.busy) return;
    setNext(null);
    void send(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next, running, loading, attachments.busy]);

  /** A copy of this analysis before a turn: its question in the box to change it, or asked again at once. */
  const branch = async (before: number, question: string, again: boolean) => {
    const from = convRef.current;
    if (!from || running) return;
    setError('');
    try {
      const { id } = await chat.fork(from, before);
      // Files waiting in the tray were uploaded to the conversation copied, not to the copy.
      attachments.discard();
      // The next message goes to the copy.
      convRef.current = id;
      await open(id);
      if (!props.dashboard) navigate(pageChatHref(props.mode === 'analysis' ? 'analysis' : 'assistant', id), { silent: true });
      props.onConversation?.(id);
      void refreshList();
      if (again) await send(question, []);
      else {
        setText(question);
        input.current?.focus();
      }
    } catch (err) {
      setError(errorText(err));
    }
  };

  const undo = useCallback(async (item: Extract<ChatItem, { kind: 'change' }>) => {
    const id = convRef.current;
    if (!id) return;
    setError('');
    try {
      const r = await chat.undo(id, item.turn, item.dashboard);
      setItems((prev) => prev.map((i) => (i === item ? { ...i, undoable: false, undone: true } : i)));
      latest.current.onChange?.({ dashboard: item.dashboard, title: item.title, from: item.from, to: r.version, blocks: item.blocks, undone: true });
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  const openEvidence = useCallback((id: string) => {
    const c = convRef.current;
    const onEvidence = latest.current.onEvidence;
    if (onEvidence && c) onEvidence(c, id);
    else setEvidence(id);
  }, []);
  const show = useCallback((change: ChatChange) => latest.current.onShow?.(change), []);
  const pinned = useCallback((change: ChatChange) => latest.current.onChange?.(change), []);
  const suggest = useCallback((value: string) => {
    setText(value);
    input.current?.focus();
  }, []);
  const closeEvidence = useCallback(() => setEvidence(null), []);

  /** Stops the answer on the server, wherever it runs; the stream then ends by itself. Without the server, the request is dropped. */
  const stop = async () => {
    const id = convRef.current;
    if (id) {
      try {
        if ((await chat.stop(id)).stopped) return;
      } catch {
        // Unreachable: the request is dropped below, and the answer stops when nobody follows it.
      }
    }
    abort.current?.abort();
  };

  // The @ being typed at the caret opens the menu of what can be named; what the team has is read the first time.
  const trigger = useMemo(() => menuTrigger(text, caret), [text, caret]);
  const menuOpen = focused && trigger !== null && dismissed !== trigger.start;
  const mentioning = menuOpen && trigger?.char === '@';
  useEffect(() => {
    if (!mentioning || knownAsked.current) return;
    knownAsked.current = true;
    chat.mentionables().then(setKnown, () => setKnown({ datasets: [], dashboards: [], guides: [] }));
  }, [mentioning]);
  // A menu closed with Escape opens again once what opened it is gone and typed again.
  const triggered = trigger !== null;
  useEffect(() => {
    if (!triggered) setDismissed(null);
  }, [triggered]);
  /** The / menu's commands: only what the panel can do now, and words to start what the assistant proposes. */
  const commands: Command[] = [
    ...(conv && !running ? [{ name: 'new', icon: MessageSquarePlus, hint: t('chat.cmd.new'), run: startNew }] : []),
    ...(!conv && !props.mode
      ? [
          { name: 'build', icon: Sparkles, hint: t('chat.cmd.build'), run: () => setNewMode('build') },
          { name: 'ask', icon: ScanSearch, hint: t('chat.cmd.ask'), run: () => setNewMode('analysis') },
        ]
      : []),
    { name: 'schedule', icon: CalendarClock, hint: t('chat.cmd.schedule'), insert: t('chat.cmd.scheduleText') },
    { name: 'remember', icon: NotebookPen, hint: t('chat.cmd.remember'), insert: t('chat.cmd.rememberText') },
  ];
  const options: MenuOption[] = !menuOpen || !trigger ? [] : trigger.char === '/' ? commandOptions(commands, saved, trigger.query) : known ? mentionOptions(known, trigger.query) : [];
  const query = trigger ? trigger.char + trigger.query : undefined;
  useEffect(() => setMenuAt(0), [query]);
  useLayoutEffect(() => {
    if (caretAfter.current === null || !input.current) return;
    input.current.setSelectionRange(caretAfter.current, caretAfter.current);
    caretAfter.current = null;
  });
  /**
   * Puts what was picked in place of what was typed after the @ or the /, and keeps what it names for the
   * message; a command does what it does instead, and a saved question starts a new conversation of its kind.
   */
  const pickOption = (option: MenuOption) => {
    if (!trigger) return;
    const end = Math.max(trigger.start + 1 + trigger.query.length, Math.min(caret, text.length));
    const insert = option.run ? '' : option.insert;
    const next = text.slice(0, trigger.start) + insert + text.slice(end);
    const at = trigger.start + insert.length;
    setText(next);
    setCaret(at);
    caretAfter.current = at;
    const mention = option.mention;
    if (mention) setPicked((now) => (now.some((m) => m.kind === mention.kind && m.name === mention.name) ? now : [...now, mention]));
    if (option.mode && !conv && !props.mode) setNewMode(option.mode);
    option.run?.();
  };

  // Saved questions: a star on a message of the person's keeps it, or lets it go.
  const savedTexts = useMemo(() => new Set(saved.map((q) => q.text)), [saved]);
  const savedOfMode = useMemo(() => saved.filter((q) => q.mode === (mode === 'analysis' ? 'analysis' : 'build')), [saved, mode]);
  const savedNow = useRef(saved);
  savedNow.current = saved;
  const modeNow = useRef(mode);
  modeNow.current = mode;
  const toggleSaved = useCallback((raw: string) => {
    const text = raw.trim();
    const known = savedNow.current.find((q) => q.text === text);
    if (known) {
      setSaved((now) => now.filter((q) => q.id !== known.id));
      chat.removeSavedQuestion(known.id).catch((err: unknown) => {
        setSaved((now) => [known, ...now]);
        setError(errorText(err));
      });
      return;
    }
    chat.saveQuestion(text, modeNow.current === 'analysis' ? 'analysis' : 'build').then(
      (q) => setSaved((now) => [q, ...now.filter((x) => x.id !== q.id)]),
      (err: unknown) => setError(errorText(err)),
    );
  }, []);
  const menuId = `${uid}-chat-menu`;

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // The menu, while it is open, takes the arrows, Enter, Tab and Escape.
    if (menuOpen && trigger && !e.nativeEvent.isComposing) {
      const option = options[menuAt];
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && options.length) {
        e.preventDefault();
        setMenuAt((at) => (at + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && option) {
        e.preventDefault();
        pickOption(option);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setDismissed(trigger.start);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(text);
    } else if (e.key === 'Escape' && running) {
      // Escape in the box stops the answer.
      e.preventDefault();
      e.stopPropagation();
      void stop();
    } else if (e.key === 'ArrowUp' && !text && lastSent.current) {
      e.preventDefault();
      setText(lastSent.current);
    }
  };

  const overLimit = usage ? usage.used_usd >= usage.limit_usd : false;
  const analysis = mode === 'analysis';
  // The box's name is what its placeholder asks, for those who cannot see the placeholder.
  const placeholder = t(props.selection ? 'chat.placeholderSelection' : analysis ? 'ana.placeholder' : props.dashboard ? 'chat.placeholder' : 'chat.placeholderNew');
  const suggestions = useMemo<MessageKey[]>(
    () =>
      analysis
        ? props.dashboard
          ? ['ana.suggest.why', 'ana.suggest.compare']
          : ['ana.suggest.drop', 'ana.suggest.waste']
        : props.dashboard
          ? ['chat.suggest.explain', 'chat.suggest.chart', 'chat.suggest.compare']
          : ['chat.suggest.newFunnel', 'chat.suggest.newExplore'],
    [analysis, props.dashboard],
  );
  // Beside a dashboard with nothing open: its last conversation (too old to open by itself), to continue.
  const lastOne = props.dashboard && !conv && !loading ? conversations[0] : undefined;
  const lastId = lastOne?.id;
  const lastTitle = lastOne?.title;
  const continueLast = useCallback(() => {
    if (!lastId) return;
    void open(lastId);
    latest.current.onConversation?.(lastId);
  }, [lastId, open]);
  const last = useMemo(() => (lastTitle !== undefined ? { title: lastTitle, onContinue: continueLast } : undefined), [lastTitle, continueLast]);
  const title = analysis ? t('ana.title') : t('chat.title');
  const tab = props.context().tab;

  return (
    <aside className={`chat${props.embedded ? ' embedded' : ''}`} aria-label={title}>
      {/* Notes are always there to write; the history and New come with conversations. */}
      <header className="chat-head" hidden={props.hideHistory}>
        {!props.embedded && <strong>{title}</strong>}
        {conversations.length > 0 && (
          <Popover
            role="dialog"
            panelClass="menu recent-menu conv-menu"
            className="btn btn-small btn-ghost chat-history"
            // One short word on the button, which ends in "…" only in a very narrow head; the whole name on hover.
            title={t('chat.history')}
            ariaLabel={null}
            disabled={running}
            label={
              <>
                <Icon icon={History} />
                <span className="btn-label">{t('chat.historyShort')}</span>
              </>
            }
          >
            {(close) => (
              <ConversationList
                dashboard={props.dashboard}
                mode={props.mode === 'analysis' ? 'analysis' : undefined}
                showMode={props.mode !== 'analysis'}
                current={conv}
                onOpen={(c) => {
                  close();
                  void open(c.id);
                  // A reload comes back to it: on the assistant's own page by its address, beside a dashboard by the dashboard's.
                  if (!props.dashboard) navigate(pageChatHref(props.mode === 'analysis' ? 'analysis' : 'assistant', c.id), { silent: true });
                  else props.onConversation?.(c.id);
                }}
                onRemoved={(id) => {
                  void refreshList();
                  if (id === conv) startNew();
                }}
              />
            )}
          </Popover>
        )}
        <Popover
          role="dialog"
          panelClass="menu notes-menu"
          className="btn btn-small btn-ghost"
          align="start"
          label={
            <>
              <Icon icon={NotebookPen} />
              <span className="btn-label">{t('notes.button')}</span>
            </>
          }
        >
          {(close) => <AssistantNotes onDone={close} />}
        </Popover>
        {conv && (
          <button type="button" className="btn btn-small btn-ghost" onClick={startNew} disabled={running}>
            {t('chat.new')}
          </button>
        )}
        {props.onClose && (
          <button type="button" className="btn btn-small btn-ghost" onClick={props.onClose} aria-label={t('chat.close')}>
            ✕
          </button>
        )}
      </header>

      {/* A log to move through, not read out as it streams: the regions below say what happened. */}
      <div className="chat-log" ref={log} role="log" aria-live="off" aria-label={t('chat.log')} onScroll={onLogScroll}>
        <ChatLog
          items={items}
          loading={loading}
          running={running}
          conv={conv}
          analysis={analysis}
          dashboard={props.dashboard}
          locale={props.locale}
          tab={tab}
          suggestions={suggestions}
          references={props.references ?? NO_REFERENCES}
          savedQuestions={savedOfMode}
          saved={savedTexts}
          onSave={shared === null ? toggleSaved : undefined}
          readOnly={shared !== null}
          hasShow={Boolean(props.onShow)}
          onSuggest={suggest}
          onBranch={analysis && shared === null && conv ? (before: number, question: string, again: boolean) => void branch(before, question, again) : undefined}
          onEvidence={openEvidence}
          onUndo={undo}
          onShow={show}
          onPinned={pinned}
          onOpen={navigate}
          last={last}
        />
        {running && behind && (
          <button type="button" className="btn btn-small chat-latest" onClick={toLatest}>
            <Icon icon={ArrowDown} />
            {t('chat.latest')}
          </button>
        )}
      </div>
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
      <p className="sr-only" role="alert">
        {alarm}
      </p>

      {shared ? (
        <div className="chat-compose chat-readonly">
          <p className="small">
            <Icon icon={Users} />
            <span>{t('ana.shared.readOnly', { owner: shared.owner })}</span>
          </p>
          <div>
            <button type="button" className="btn btn-small btn-primary" onClick={() => navigate(`/analysis?q=${encodeURIComponent(shared.question)}`)}>
              {t('ana.shared.askIt')}
            </button>
          </div>
        </div>
      ) : (
      <form
        className={`chat-compose${dragging ? ' is-dropping' : ''}`}
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
          // Back to the box: the button pressed gives way to Stop, which a second press must not reach.
          input.current?.focus();
        }}
        // Files dragged onto the box go with the next message.
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files') || overLimit) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          setDragging(false);
          attachments.add([...e.dataTransfer.files]);
        }}
      >
        <ErrorText small>{error}</ErrorText>
        {overLimit && (
          <p className="chat-notice">
            <Icon icon={TriangleAlert} />
            <span>{t('chat.notice.limit')}</span>
          </p>
        )}
        {props.selection && (
          <div className="chat-selection">
            <span>{t('chat.about', { what: props.selection })}</span>
            {props.onClearSelection && (
              <button type="button" className="btn btn-small btn-ghost" onClick={props.onClearSelection} aria-label={t('sel.clear')}>
                ✕
              </button>
            )}
          </div>
        )}
        {elsewhere && <p className="chat-progress">{t('chat.elsewhere')}</p>}
        {retry && !running && (
          <div className="chat-retry">
            <span className="muted small">{t('chat.retry.why')}</span>
            {retry.stored ? (
              <button type="button" className="btn btn-small" onClick={() => void send(t('chat.retry.continueText'), [])}>
                {t('chat.retry.continue')}
              </button>
            ) : (
              <button type="button" className="btn btn-small" onClick={() => void send(retry.text, retry.files)}>
                {t('chat.retry.again')}
              </button>
            )}
          </div>
        )}
        {queued && (
          <div className="chat-queued">
            <span className="small">
              {t('chat.queued')} <q>{queued.length > 80 ? `${queued.slice(0, 79)}…` : queued}</q>
            </span>
            <button
              type="button"
              className="btn btn-small btn-ghost"
              onClick={() => {
                setText((now) => (now ? now : queued));
                setQueued(null);
              }}
            >
              {t('common.cancel')}
            </button>
          </div>
        )}
        <AttachmentTray files={attachments.pending} onRemove={attachments.remove} />
        <label className="sr-only" htmlFor={`${uid}-chat-input`}>
          {placeholder}
        </label>
        <div className="chat-input">
          {menuOpen && (
            <ComposerMenu
              id={menuId}
              char={trigger?.char ?? '@'}
              options={options}
              active={menuAt}
              loading={mentioning && known === null}
              onPick={pickOption}
              onActive={setMenuAt}
            />
          )}
          <textarea
            id={`${uid}-chat-input`}
            ref={input}
            rows={3}
            value={text}
            placeholder={placeholder}
            aria-describedby={`${uid}-chat-hint`}
            aria-autocomplete="list"
            aria-controls={menuOpen ? menuId : undefined}
            aria-activedescendant={menuOpen && options.length ? `${menuId}-${menuAt}` : undefined}
            onChange={(e) => {
              setText(e.target.value);
              setCaret(e.target.selectionStart);
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onKeyDown={onKey}
            // A picture pasted (a screenshot) goes with the next message.
            onPaste={(e) => {
              const pasted = [...e.clipboardData.files];
              if (!pasted.length) return;
              e.preventDefault();
              attachments.add(pasted);
            }}
            disabled={overLimit}
            maxLength={MAX_MESSAGE_CHARS}
          />
          <span id={`${uid}-chat-hint`} className="sr-only">
            {t('chat.mention.hint')}
          </span>
        </div>
        <div className="chat-foot">
          <div className="chat-foot-start">
            {!conv && !props.mode ? (
              <Segmented
                className="seg chat-modes"
                label={t('ana.modes')}
                value={newMode}
                options={['build', 'analysis'] as const}
                text={(m) => t(m === 'build' ? 'chat.mode.build' : 'chat.mode.analysis')}
                onChange={setNewMode}
              />
            ) : props.mode === 'analysis' ? (
              // The analysis page says it only reads data at its top: not twice.
              <span />
            ) : (
              <span className="muted small">{t(analysis ? 'chat.foot.analysis' : 'chat.foot.build')}</span>
            )}
            <button
              type="button"
              className="btn btn-icon btn-ghost btn-small"
              aria-label={t('attach.add')}
              title={t('attach.add')}
              // Files added while an answer runs go with the message waiting for it, as pasted or dropped ones do.
              disabled={overLimit || shared !== null}
              onClick={() => picker.current?.click()}
            >
              <Icon icon={Paperclip} />
            </button>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              accept={ACCEPTED_FILES}
              onChange={(e) => {
                attachments.add([...(e.target.files ?? [])]);
                e.target.value = '';
              }}
            />
            <ModelPicker choices={choices} role={analysis ? 'analysis' : 'build'} value={chosen} onChange={choose} disabled={running} />
          </div>
          {running ? (
            <button
              key="stop"
              type="button"
              className="btn btn-small"
              title={t('chat.stopKey')}
              // The second click of a double click on Send lands here: only a click of its own stops the answer.
              onClick={(e) => {
                if (e.detail <= 1) void stop();
              }}
            >
              <Icon icon={Square} />
              {t('chat.stop')}
            </button>
          ) : (
            <button key="send" type="submit" className="btn btn-small btn-primary" disabled={!text.trim() || overLimit || loading || attachments.busy}>
              <Icon icon={ArrowUp} />
              {t('chat.send')}
            </button>
          )}
        </div>
        {usage && usage.enabled && (
          <p className="chat-usage">
            {conv && meter && meter.usd > 0 && <ConversationMeter usage={meter} />}
            <span>{t('chat.usage', { used: formatUsd(usage.used_usd), limit: formatUsd(usage.limit_usd) })}</span>
            <span className="meter" aria-hidden="true">
              <i style={{ width: `${Math.min(100, (usage.used_usd / Math.max(usage.limit_usd, 0.01)) * 100)}%` }} />
            </span>
          </p>
        )}
      </form>
      )}
      {evidence && conv && <EvidenceDialog conversation={conv} id={evidence} onClose={closeEvidence} />}
    </aside>
  );
}

/**
 * What the open conversation has cost, and how full it is: a bar of its last
 * request against the point where older tool results are left out (the mark)
 * and the point where its start is summarized (the end).
 */
function ConversationMeter({ usage }: { usage: ConversationUsage }) {
  const tokens = (n: number) => new Intl.NumberFormat(currentLanguage(), { notation: 'compact' }).format(n);
  const full = Math.min(100, (usage.context_tokens / CONTEXT_SUMMARY_AT) * 100);
  const label = t('chat.context', { tokens: tokens(usage.context_tokens), trim: tokens(CONTEXT_TRIM_AT), summary: tokens(CONTEXT_SUMMARY_AT) });
  return (
    <>
      <span>{t('chat.usage.conversation', { usd: formatUsd(usage.usd) })}</span>
      {usage.context_tokens > 0 && (
        <span className="meter context" role="img" aria-label={label} title={label}>
          <i style={{ width: `${full}%` }} />
          <b style={{ left: `${(CONTEXT_TRIM_AT / CONTEXT_SUMMARY_AT) * 100}%` }} />
        </span>
      )}
    </>
  );
}

// The assistant's own pages (Analysis, Talk freely) live in chat/AnalysisPage.tsx.
export { AnalysisPage, AssistantPage } from './chat/AnalysisPage';
