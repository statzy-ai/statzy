import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check, MessageSquarePlus, RotateCcw } from 'lucide-react';
import { activeTeamId, api, errorText, type CommentInput, type CommentList, type CommentPerson, type CommentThread, type DashboardComment } from '../../api';
import { relativeTime, t } from '../../i18n';
import { confirmAction, ErrorText, Icon } from '../../ui';
import { ON_OPEN, setQueryData, useQuery } from '../../lib/query';
import { matches } from '../../lib/text';
import { Segmented } from '../../choices';
import { useSuggestions } from '../../suggestions';

/**
 * Comments on the blocks of a dashboard (CRE-15): threads grouped by the
 * block they are on, in the order of the page, open or resolved. Anyone who
 * sees the dashboard writes one, replies, and mentions others who see it with
 * @; they get an email. Comments never change the dashboard.
 */

type Filter = 'open' | 'resolved';

/** A comment's text with the people it mentions marked. */
function Body({ comment }: { comment: DashboardComment }) {
  if (comment.body === null) return <p className="comment-body muted">{t('cm.deleted')}</p>;
  const names = comment.mentions.map((m) => `@${m.name}`).sort((a, b) => b.length - a.length);
  if (!names.length) return <p className="comment-body">{comment.body}</p>;
  const pattern = new RegExp(`(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g');
  return (
    <p className="comment-body">
      {comment.body.split(pattern).map((part, i) =>
        names.includes(part) ? (
          <span key={i} className="mention">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </p>
  );
}

/**
 * Where a comment is written: a text with @ suggestions of the people who
 * see the dashboard. Up and down choose a suggestion, Enter or Tab takes it,
 * Escape closes them; Ctrl+Enter sends.
 */
export function CommentBox(props: {
  people: CommentPerson[];
  label: string;
  submitLabel: string;
  initial?: CommentInput | undefined;
  autoFocus?: boolean;
  onSubmit: (input: CommentInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const [text, setText] = useState(props.initial?.body ?? '');
  const [chosen, setChosen] = useState<Map<string, string>>(
    () => new Map((props.initial?.mentions ?? []).flatMap((id) => props.people.filter((p) => p.id === id).map((p) => [p.id, p.name] as const))),
  );
  const [query, setQuery] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  // Where the caret goes after a mention is put in: right after the text is drawn, before any other key.
  const [caret, setCaret] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (caret === null || !area.current) return;
    area.current.focus();
    area.current.setSelectionRange(caret, caret);
    setCaret(null);
  }, [caret]);
  const queryAt = (value: string, caret: number) => /(?:^|\s)@([^\s@]{0,30})$/.exec(value.slice(0, caret))?.[1] ?? null;
  /** The people whose name matches what follows an @ just before the caret. */
  const { people } = props;
  const suggestions = useMemo(() => (query === null ? [] : people.filter((p) => !p.me && matches(p.name, query)).slice(0, 6)), [query, people]);
  const open = suggestions.length > 0;

  const look = (value: string, caret: number) => setQuery(queryAt(value, caret));
  const take = (p: CommentPerson) => {
    const el = area.current;
    // What the text area holds now: a key may come before the last letter typed was drawn.
    const value = el?.value ?? text;
    const caret = el?.selectionStart ?? value.length;
    const before = value.slice(0, caret).replace(/@([^\s@]{0,30})$/, `@${p.name} `);
    const next = before + value.slice(caret);
    setText(next);
    setChosen((now) => new Map(now).set(p.id, p.name));
    setQuery(null);
    setCaret(before.length);
  };
  const send = () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    setError('');
    const mentions = [...chosen].filter(([, name]) => body.includes(`@${name}`)).map(([id]) => id);
    props.onSubmit({ body, mentions }).then(
      () => {
        setBusy(false);
        setText('');
        setChosen(new Map());
      },
      (err: unknown) => {
        setBusy(false);
        setError(errorText(err));
      },
    );
  };
  const suggest = useSuggestions(suggestions, { open, onPick: take, query, tab: true });
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (suggest.onKeyDown(e)) return;
    if (open && e.key === 'Escape') {
      e.preventDefault();
      setQuery(null);
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      send();
    }
  };

  return (
    <div className="comment-box">
      <div className="comment-input">
        <textarea
          ref={area}
          rows={3}
          value={text}
          maxLength={2000}
          aria-label={props.label}
          placeholder={t('cm.placeholder')}
          autoFocus={props.autoFocus}
          {...suggest.box}
          onChange={(e) => {
            setText(e.target.value);
            look(e.target.value, e.target.selectionStart);
          }}
          onKeyDown={keys}
          onBlur={() => setTimeout(() => setQuery(null), 150)}
        />
        <ul {...suggest.list} className="menu mention-menu" aria-label={t('cm.mention')} hidden={!open}>
          {suggestions.map((p, i) => (
            <li key={p.id} {...suggest.option(i)} className={i === suggest.active ? 'active' : undefined}>
              {p.name}
            </li>
          ))}
        </ul>
      </div>
      <ErrorText small>{error}</ErrorText>
      <div className="row">
        <button type="button" className="btn btn-small btn-primary" disabled={busy || !text.trim()} onClick={send}>
          {props.submitLabel}
        </button>
        {props.onCancel && (
          <button type="button" className="btn btn-small btn-ghost" onClick={props.onCancel}>
            {t('common.cancel')}
          </button>
        )}
        <span className="muted small">{t('cm.hint')}</span>
      </div>
    </div>
  );
}

function Thread(props: {
  name: string;
  thread: CommentThread;
  people: CommentPerson[];
  canModerate: boolean;
  readOnly: boolean;
  focused: boolean;
  onChanged: (thread: CommentThread | null, id: string) => void;
}) {
  const { thread } = props;
  // The thread an email's link points at comes into view (by its element: the page may be open in two tabs).
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (props.focused) box.current?.scrollIntoView?.({ block: 'center' });
  }, [props.focused]);
  const [replying, setReplying] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState('');
  const run = (work: () => Promise<{ thread: CommentThread | null }>) => {
    // An earlier failure says nothing of this action.
    setError('');
    return work().then(
      (r) => props.onChanged(r.thread, thread.id),
      (err: unknown) => setError(errorText(err)),
    );
  };
  const remove = async (c: CommentThread['comments'][number]) => {
    if (await confirmAction(t(c.mine ? 'cm.confirmDelete' : 'cm.confirmDeleteOther', { who: c.author ?? '' }), { danger: true, confirm: t('common.delete') })) await run(() => api.deleteComment(props.name, c.id));
  };
  // A reply or an edit that fails stays in its box, with the reason, for the person to send again. Once taken, the box
  // closes in the same step as the list changes: the list is drawn at once, and the text would show in both.
  const submit = async (work: () => Promise<{ thread: CommentThread | null }>, close: () => void) => {
    const r = await work();
    setError('');
    close();
    props.onChanged(r.thread, thread.id);
  };
  return (
    <article ref={box} className={`comment-thread${props.focused ? ' focused' : ''}${thread.resolved ? ' resolved' : ''}`} aria-label={t('cm.thread', { who: thread.comments[0]?.author ?? '—' })}>
      {thread.comments.map((c) =>
        editing === c.id ? (
          <CommentBox
            key={c.id}
            people={props.people}
            label={t('cm.edit')}
            submitLabel={t('common.save')}
            initial={{ body: c.body ?? '', mentions: c.mentions.map((m) => m.id) }}
            autoFocus
            onSubmit={(input) => submit(() => api.editComment(props.name, c.id, input), () => setEditing(null))}
            onCancel={() => setEditing(null)}
          />
        ) : (
          <div key={c.id} className="comment">
            <div className="comment-meta small">
              <strong>{c.author ?? t('cm.someone')}</strong>
              <span className="muted">
                {relativeTime(c.created_at)}
                {c.edited_at ? ` · ${t('cm.edited')}` : ''}
              </span>
            </div>
            <Body comment={c} />
            {c.body !== null && !props.readOnly && (c.mine || props.canModerate) && (
              <div className="row comment-actions">
                {c.mine && (
                  <button type="button" className="btn btn-small btn-ghost" onClick={() => setEditing(c.id)}>
                    {t('cm.edit')}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-small btn-ghost"
                  onClick={() => void remove(c)}
                >
                  {t('common.delete')}
                </button>
              </div>
            )}
          </div>
        ),
      )}
      {thread.resolved && <p className="muted small">{t('cm.resolvedBy', { who: thread.resolved_by ?? '—', when: thread.resolved_at ? relativeTime(thread.resolved_at) : '' })}</p>}
      <ErrorText small>{error}</ErrorText>
      {!props.readOnly && (
        <>
          {replying ? (
            <CommentBox
              people={props.people}
              label={t('cm.reply')}
              submitLabel={t('cm.send')}
              autoFocus
              onSubmit={(input) => submit(() => api.replyComment(props.name, thread.id, input), () => setReplying(false))}
              onCancel={() => setReplying(false)}
            />
          ) : (
            <div className="row">
              <button type="button" className="btn btn-small" onClick={() => setReplying(true)}>
                {t('cm.reply')}
              </button>
              {thread.can_resolve && (
                <button type="button" className="btn btn-small btn-ghost" onClick={() => void run(() => api.resolveComment(props.name, thread.id, !thread.resolved))}>
                  <Icon icon={thread.resolved ? RotateCcw : Check} />
                  {t(thread.resolved ? 'cm.reopen' : 'cm.resolve')}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </article>
  );
}

export function CommentsPanel(props: {
  name: string;
  /** The blocks of the page, in order, to group the threads and to choose one. */
  blocks: { name: string; label: string }[];
  /** A block to start a comment on (from a selection). */
  startOn: string | null;
  onStarted: () => void;
  /** A thread to show (from an email's link). */
  focus: string | null;
  onOpenCount: (n: number) => void;
  /** An archived dashboard: comments are read, not written. */
  readOnly: boolean;
}) {
  const key = ['comments', activeTeamId(), props.name];
  const { data, error } = useQuery(key, () => api.comments(props.name), ON_OPEN);
  /** What a change answered goes in the list, without reading it again. */
  const setThreads = (change: (now: CommentThread[]) => CommentThread[]) => setQueryData<CommentList | undefined>(key, (now) => now && { ...now, threads: change(now.threads) });
  const [filter, setFilter] = useState<Filter>('open');
  const [composing, setComposing] = useState<string | null>(null);

  // A thread an email's link asks for, resolved since: its list is the one shown, once the threads are here.
  const read = data !== undefined;
  const showAsked = useEffectEvent((id: string) => {
    if (data?.threads.find((th) => th.id === id)?.resolved) setFilter('resolved');
  });
  useEffect(() => {
    if (read && props.focus) showAsked(props.focus);
  }, [read, props.focus]);

  const count = useEffectEvent((n: number) => props.onOpenCount(n));
  useEffect(() => {
    if (data) count(data.threads.filter((th) => !th.resolved).length);
  }, [data]);

  // A selection asks to comment on its block.
  const started = useEffectEvent(() => props.onStarted());
  useEffect(() => {
    if (props.startOn) {
      setComposing(props.startOn);
      setFilter('open');
      started();
    }
  }, [props.startOn]);

  if (!data) return error ? <ErrorText>{error}</ErrorText> : <p className="muted">{t('app.loading')}</p>;

  const changed = (thread: CommentThread | null, id: string) => setThreads((now) => (thread ? now.map((th) => (th.id === id ? thread : th)) : now.filter((th) => th.id !== id)));
  const shown = data.threads.filter((th) => th.resolved === (filter === 'resolved'));
  const known = new Set(props.blocks.map((b) => b.name));
  const groups = [
    ...props.blocks.map((b) => ({ key: b.name, label: b.label, threads: shown.filter((th) => th.block === b.name) })),
    // Blocks no longer in the version on screen keep their threads.
    { key: '', label: t('cm.otherBlocks'), threads: shown.filter((th) => !known.has(th.block)) },
  ].filter((g) => g.threads.length);
  const total = (f: Filter) => data.threads.filter((th) => th.resolved === (f === 'resolved')).length;
  const blockName = composing ?? props.blocks[0]?.name ?? '';

  return (
    <div className="stack comments-panel">
      <div className="row spread">
        <Segmented label={t('cm.filter')} value={filter} options={['open', 'resolved'] as const} text={(f) => t(f === 'open' ? 'cm.open' : 'cm.resolved', { n: total(f) })} onChange={setFilter} />
        {!props.readOnly && composing === null && props.blocks.length > 0 && (
          <button type="button" className="btn btn-small" onClick={() => setComposing(props.blocks[0]!.name)}>
            <Icon icon={MessageSquarePlus} />
            {t('cm.new')}
          </button>
        )}
      </div>
      {composing !== null && (
        <div className="panel comment-new">
          <label className="field">
            <span>{t('cm.on')}</span>
            <select value={blockName} onChange={(e) => setComposing(e.target.value)}>
              {props.blocks.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.label}
                </option>
              ))}
            </select>
          </label>
          <CommentBox
            people={data.people}
            label={t('cm.new')}
            submitLabel={t('cm.send')}
            autoFocus
            onSubmit={async (input) => {
              const r = await api.startComment(props.name, blockName, input);
              setThreads((now) => [...now, r.thread]);
              setComposing(null);
            }}
            onCancel={() => setComposing(null)}
          />
        </div>
      )}
      {groups.length === 0 && composing === null && <p className="muted small">{t(filter === 'open' ? 'cm.noneOpen' : 'cm.noneResolved')}</p>}
      {data.older && <p className="muted small">{t('cm.older')}</p>}
      {groups.map((g) => (
        <section key={g.key || 'other'} className="comment-group" aria-label={g.label}>
          <h3 className="comment-block">{g.label}</h3>
          {g.threads.map((th) => (
            <Thread
              key={th.id}
              name={props.name}
              thread={th}
              people={data.people}
              canModerate={data.can_moderate}
              readOnly={props.readOnly}
              focused={th.id === props.focus}
              onChanged={changed}
            />
          ))}
        </section>
      ))}
    </div>
  );
}
