import {
  Component,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ErrorInfo,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { Link } from './router';
import { Check, ChevronRight, CircleCheck, Copy, Info, TriangleAlert, type LucideIcon } from 'lucide-react';
import { errorText, type DataFormat, type InvitationSent } from './api';
import { currentLanguage, LANGUAGES, localized, pickLanguage, t, translateError, useErrorTexts, type Language } from './i18n';
import { useEscapeLayer } from './layers';

/** Small pieces shared by several pages. */

/**
 * Copies text to the clipboard. The clipboard API exists only on https (and
 * localhost); on a plain-http install the browser's older copy command does it.
 */
export async function copyText(text: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Refused (no permission, the page not focused): try the older way.
    }
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '0';
  area.style.left = '0';
  area.style.opacity = '0';
  const previous = document.activeElement as HTMLElement | null;
  document.body.appendChild(area);
  area.select();
  let ok: boolean;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  previous?.focus?.();
  return ok;
}

/** Selects the text shown next to a copy button, for the person to copy it themselves. */
function selectBeside(button: HTMLElement) {
  const host = button.closest('.code-row, .copy-host');
  const shown = host?.querySelector<HTMLElement>('input, textarea, code, pre');
  if (!shown) return;
  if (shown instanceof HTMLInputElement || shown instanceof HTMLTextAreaElement) {
    shown.focus();
    shown.select();
    return;
  }
  const range = document.createRange();
  range.selectNodeContents(shown);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

export function CopyButton({ text, label, icon, className }: { text: string; label?: string; icon?: boolean; className?: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'manual'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const said = state === 'done' ? t('connect.copied') : state === 'manual' ? t('copy.manual') : '';
  const name = label ?? t('connect.copy');
  return (
    <>
      <button
        type="button"
        className={className ?? 'btn btn-small'}
        // With an icon, its words may be hidden where space is short: the title keeps the name.
        title={icon ? name : undefined}
        onClick={(e) => {
          const button = e.currentTarget;
          clearTimeout(timer.current);
          setState('idle');
          void copyText(text).then((ok) => {
            if (!ok) selectBeside(button);
            setState(ok ? 'done' : 'manual');
            // Back to its name after a moment: the word that it was copied, or how to copy it by hand, a little longer.
            timer.current = setTimeout(() => setState('idle'), ok ? 1500 : 6000);
          });
        }}
      >
        {icon && <Icon icon={state === 'done' ? Check : Copy} />}
        {icon ? <span className="btn-text">{said || name}</span> : said || name}
      </button>
      {/* Said aloud by screen readers: the button's own text changing may not be. */}
      <span className="sr-only" aria-live="polite">
        {said}
      </span>
    </>
  );
}

/**
 * Loads data once and on demand; keeps the last good value while reloading. An older answer never replaces a newer
 * one. When deps change (another team, another month), what was loaded for the old ones is no longer given: the
 * page shows it is loading, or that the load failed, instead of the old figures under the new name.
 */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  // The caller lists what load reads, as for useCallback (the lint checks each call of useLoad the same way).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);
  // What was loaded, with the load it came from: run changes with deps.
  const [got, setGot] = useState<{ of: () => Promise<T>; data: T | null; error: string } | null>(null);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const value = await run();
      if (mine !== seq.current) return;
      setGot({ of: run, data: value, error: '' });
    } catch (err) {
      if (mine === seq.current) setGot((was) => ({ of: run, data: was?.of === run ? was.data : null, error: errorText(err) }));
    }
  }, [run]);
  useEffect(() => {
    void reload();
    // Answers that arrive after the page went away are dropped. seq counts loads (it is no element): moving
    // past the latest count, whatever it is by then, is the point.
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps
      seq.current++;
    };
  }, [reload]);
  const mine = got?.of === run ? got : null;
  return { data: mine?.data ?? null, error: mine?.error ?? '', reload };
}

/**
 * A dialog over the page: the focus moves into it when it opens (to the element
 * marked data-autofocus, else the first control), Tab stays inside it, and the
 * focus goes back where it was when it closes. Off while its page is behind.
 */
export function useDialogFocus(ref: RefObject<HTMLElement | null>, active = true, focusFirst = true) {
  useEffect(() => {
    const box = ref.current;
    if (!active || !box) return;
    const previous = document.activeElement as HTMLElement | null;
    const focusable = () =>
      Array.from(box.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), iframe, [tabindex]:not([tabindex="-1"])')).filter(
        (el) => !el.closest('[hidden]'),
      );
    if (focusFirst) (box.querySelector<HTMLElement>('[data-autofocus]') ?? focusable()[0] ?? box).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const list = focusable();
      const first = list[0];
      const last = list.at(-1);
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    box.addEventListener('keydown', onKey);
    return () => {
      box.removeEventListener('keydown', onKey);
      // Focus already inside when it opened (focusFirst false) has nowhere outside to go back to.
      if (previous?.isConnected && !box.contains(previous)) previous.focus();
    };
  }, [ref, active, focusFirst]);
}

/** How wide a dialog is (styles.css: .modal.size-*): 440, 600, 720 px, or as wide as the page allows (1100). */
export type DialogSize = 'small' | 'medium' | 'large' | 'wide';

/**
 * A dialog over the page: above everything (OnTop), the focus kept inside and given back on closing (it starts on
 * what is marked data-autofocus, else the first thing that takes it), Escape (as the top-most layer) and a click on
 * the backdrop close it. It is named by its heading (`labelledBy`, its id) or by `label` when it has none. A modal
 * brings its own head and body (.modal-head, .modal-body); a palette (the search over everything) is a box near
 * the top of the window. `active` is false while its tab is behind another.
 */
export function Dialog({
  onClose,
  labelledBy,
  label,
  active = true,
  size = 'wide',
  kind = 'modal',
  className,
  onKeyDown,
  children,
}: ({ labelledBy: string; label?: undefined } | { label: string; labelledBy?: undefined }) & {
  onClose: () => void;
  active?: boolean;
  size?: DialogSize;
  kind?: 'modal' | 'palette';
  className?: string;
  onKeyDown?: (e: ReactKeyboardEvent<HTMLDivElement>) => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useDialogFocus(box, active);
  useEscapeLayer(active, onClose);
  const look = kind === 'palette' ? 'palette' : `modal size-${size}`;
  return (
    <OnTop>
      {/* A press that starts inside the dialog and ends on the backdrop (selecting text) does not close it. */}
      <div className={kind === 'palette' ? 'palette-scrim' : 'modal-backdrop'} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div className={className ? `${look} ${className}` : look} role="dialog" aria-modal="true" aria-labelledby={labelledBy} aria-label={label} ref={box} onKeyDown={onKeyDown}>
          {children}
        </div>
      </div>
    </OnTop>
  );
}

/**
 * Runs an action, shows its error, and reports when it is busy. `describe` says an error in words (a passkey's
 * own, a sign-in's wrong password): keep it one function, defined outside the component.
 */
export function useAction(describe: (err: unknown) => string = errorText) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = useCallback(
    async (action: () => Promise<unknown>): Promise<boolean> => {
      setBusy(true);
      setError('');
      try {
        await action();
        return true;
      } catch (err) {
        setError(describe(err));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [describe],
  );
  /** Asks first (confirmAction), and runs only when the person goes ahead; false when they go back or it fails. */
  const confirmRun = useCallback(
    async (message: string, options: { confirm?: string; danger?: boolean }, action: () => Promise<unknown>): Promise<boolean> =>
      (await confirmAction(message, options)) && run(action),
    [run],
  );
  return { busy, error, setError, run, confirmRun };
}

/**
 * A setting that saves as soon as it changes (a select, a switch): which one just saved, for a short
 * "Saved" mark beside it. `mark(key)` after the save; `saved === key` while the mark shows.
 */
export function useSavedMark(ms = 2400) {
  const [saved, setSaved] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const mark = useCallback(
    (key: string) => {
      clearTimeout(timer.current);
      setSaved(key);
      timer.current = setTimeout(() => setSaved(null), ms);
    },
    [ms],
  );
  return { saved, mark };
}

/** The short "Saved" beside a setting that saved itself; read out once by screen readers. */
export function SavedMark({ show, label }: { show: boolean; /** What saving did, when "Saved" alone says too little. */ label?: string }) {
  return (
    <span className="saved-mark" role="status">
      {show && (
        <>
          <Icon icon={Check} />
          {label ?? t('common.savedShort')}
        </>
      )}
    </span>
  );
}

/** An error, in the signal colour and always with its icon: colour alone does not say it. */
export function ErrorText({
  children,
  small,
  action,
  id,
  quiet,
}: {
  children: ReactNode;
  small?: boolean;
  action?: ReactNode;
  /** For the fields it is about to point at (aria-describedby). */
  id?: string;
  /** Not said aloud when it appears: something else announces it (the chat says how an answer ended). */
  quiet?: boolean;
}) {
  if (!children) return null;
  return (
    <p className={`form-error${small ? ' small' : ''}`} role={quiet ? undefined : 'alert'} id={id}>
      <Icon icon={TriangleAlert} />
      <span className="form-error-text">{children}</span>
      {action}
    </p>
  );
}

/**
 * What the server kept of something that failed on its own (a schedule, a file read again, one piece of an import),
 * in the person's language: the texts of the errors load when there is one to show.
 */
export function KeptError({ message, code, params }: { message: string | null | undefined; code?: string | null | undefined; params?: Record<string, unknown> | null | undefined }) {
  useErrorTexts(Boolean(code));
  return <>{translateError(message ?? '', code ?? undefined, params ?? undefined)}</>;
}

/*
 * Asking before doing something that cannot be taken back, in the app's own
 * dialog instead of the browser's: it speaks the app's language, keeps the
 * focus inside, and starts on Cancel.
 */

interface Question {
  message: string;
  /** The words of the button that goes ahead (the action itself: Delete, Revoke…). */
  confirm?: string | undefined;
  /** The action destroys something: its button is in the signal colour. */
  danger?: boolean | undefined;
  /** Several ways to go ahead, one button each (CSV, Excel…), instead of one. */
  choices?: { id: string; label: string }[] | undefined;
  /** The choice made ('yes' when there is one way), or null when the person goes back. */
  answer: (choice: string | null) => void;
}

let askHost: ((q: Question) => void) | null = null;

/** Asks the person to confirm; true when they go ahead. Without the dialog on the page, the browser asks. */
export function confirmAction(message: string, options: { confirm?: string; danger?: boolean } = {}): Promise<boolean> {
  const host = askHost;
  if (!host) return Promise.resolve(window.confirm(message));
  return new Promise((answer) => host({ message, confirm: options.confirm, danger: options.danger, answer: (choice) => answer(choice === 'yes') }));
}

/** Asks the person to choose one way to go ahead; its id, or null when they go back. Without the dialog on the page, the first. */
export function chooseAction(message: string, choices: { id: string; label: string }[]): Promise<string | null> {
  const host = askHost;
  if (!host) return Promise.resolve(choices[0]?.id ?? null);
  return new Promise((answer) => host({ message, choices, answer }));
}

/**
 * The format to download data in: CSV, or one a plugin adds (Excel), asked
 * only when there is more than CSV. Null when the person goes back.
 */
export async function chooseDataFormat(formats: readonly DataFormat[], name: string): Promise<{ id: string; extension: string } | null> {
  if (!formats.length) return { id: 'csv', extension: 'csv' };
  const id = await chooseAction(t('download.as', { name }), [{ id: 'csv', label: 'CSV' }, ...formats.map((f) => ({ id: f.id, label: localized(f, 'title') }))]);
  if (!id) return null;
  return id === 'csv' ? { id, extension: 'csv' } : { id, extension: formats.find((f) => f.id === id)?.extension ?? id };
}

/** Where confirmAction asks: once, at the root of the app. */
export function ConfirmHost() {
  const [question, setQuestion] = useState<Question | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    askHost = (q) =>
      setQuestion((now) => {
        // A question still open counts as answered no: only one is asked at a time.
        now?.answer(null);
        return q;
      });
    return () => {
      askHost = null;
    };
  }, []);
  useDialogFocus(box, question !== null);
  const answer = (choice: string | null) => {
    question?.answer(choice);
    setQuestion(null);
  };
  // Asked last, it is the top-most layer: Escape answers no, and leaves the menu or dialog it came from open.
  useEscapeLayer(question !== null, () => answer(null));
  if (!question) return null;
  return (
    <div className="modal-backdrop confirm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && answer(null)}>
      {/* Named by its question, its only words: an alert dialog needs a name, and the question said twice would be read twice. */}
      <div className="modal confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby={id} ref={box}>
        <p id={id} className="confirm-text">
          {question.message}
        </p>
        <div className="row end">
          <button type="button" className="btn" onClick={() => answer(null)} data-autofocus>
            {t('common.cancel')}
          </button>
          {question.choices ? (
            question.choices.map((c, i) => (
              <button key={c.id} type="button" className={`btn ${i === 0 ? 'btn-primary' : ''}`} onClick={() => answer(c.id)}>
                {c.label}
              </button>
            ))
          ) : (
            <button type="button" className={`btn ${question.danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => answer('yes')}>
              {question.confirm ?? t('common.confirm')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** A status in the signal colour (an invitation expired, a connection failing): with its icon, never by colour alone. */
export function WarnTag({ children }: { children: ReactNode }) {
  return (
    <span className="tag warn">
      <Icon icon={TriangleAlert} />
      {children}
    </span>
  );
}

/** A text's opening: its first sentence, or two when the first is short; null when the text is short already. */
export function introSplit(text: string): [string, string] | null {
  if (text.split(/\s+/).length <= 30) return null;
  // A sentence ends at . ! ? or … followed by a space and a capital (so "2.0" or "e.g. a" do not end one).
  const sentences: string[] = [];
  let start = 0;
  for (const m of text.matchAll(/[.!?…]\s+(?=[\p{Lu}¿¡(“"«])/gu)) {
    const end = m.index + m[0].length;
    sentences.push(text.slice(start, end));
    start = end;
  }
  sentences.push(text.slice(start));
  let n = 1;
  let head = sentences[0]!;
  if (head.split(/\s+/).filter(Boolean).length < 10 && sentences.length > 2) head += sentences[n++]!;
  const rest = sentences.slice(n).join('').trim();
  return rest ? [head.trim(), rest] : null;
}

/**
 * A settings section's explanation: the opening in view, the rest under "How it works", read once and
 * then out of the way of the controls. A short text shows whole.
 */
export function SectionIntro({ text }: { text: string }) {
  const parts = introSplit(text);
  if (!parts) return <p className="muted">{text}</p>;
  return (
    <div className="section-intro">
      <p className="muted">{parts[0]}</p>
      <details className="intro-more">
        <summary>{t('common.howItWorks')}</summary>
        <p className="muted">{parts[1]}</p>
      </details>
    </div>
  );
}

/**
 * A settings section: a title, one line at most under it, an action on its right, and its settings below in one
 * box, a row each (SettingRow). What takes longer to say goes behind an ⓘ (info), not in the page.
 */
export function SettingsSection(props: {
  title: string;
  description?: string;
  info?: string;
  action?: ReactNode;
  /** Its children are cards of their own (a connection, a guide): one under another, not rows of one box. */
  cards?: boolean;
  /**
   * A list (people, datasets, a log): it takes the width there is, to show its columns side by side. A section of
   * settings stays as wide as a name and its control read together.
   */
  wide?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={`set-section${props.wide ? ' wide' : ''}`} aria-labelledby={id}>
      <div className="set-head">
        <div>
          {/* The ⓘ beside the title, not in it: the section is named by its title alone. */}
          <div className="set-title">
            <h2 id={id}>{props.title}</h2>
            {props.info && <InfoTip text={props.info} about={props.title} />}
          </div>
          {props.description && <p>{props.description}</p>}
        </div>
        {props.action}
      </div>
      <div className={props.cards ? 'set-cards' : 'set-box'}>{props.children}</div>
    </section>
  );
}

/**
 * One setting: its name and a line on the left, its control on the right, anything longer (a list, a form, what
 * to copy) below across the row. id names the control, so the name labels it and the line describes it:
 * the control takes id and aria-describedby={`${id}-desc`}. A row whose control is a few buttons, not one
 * field, is plain: its name is text, and the buttons say what they do. A list of things (people, datasets) is
 * a ListTable, not rows of settings.
 */
export function SettingRow(props: {
  id: string;
  label: ReactNode;
  description?: ReactNode;
  info?: string;
  /** What the info tip is about, when the label is not plain text: several tips in one section then read apart. */
  infoAbout?: string;
  control?: ReactNode;
  children?: ReactNode;
  plain?: boolean;
}) {
  return (
    <div className="set-row">
      <div className="set-label">
        <span className="set-name">
          {props.plain ? <span id={`${props.id}-name`}>{props.label}</span> : <label htmlFor={props.id}>{props.label}</label>}
          {props.info && <InfoTip text={props.info} about={props.infoAbout ?? (typeof props.label === 'string' ? props.label : '')} />}
        </span>
        {props.description && <p id={`${props.id}-desc`}>{props.description}</p>}
      </div>
      {props.control && <div className="set-control">{props.control}</div>}
      {props.children && <div className="set-extra">{props.children}</div>}
    </div>
  );
}

/** A column of a ListTable: its heading, how wide, what kind of cell, and what each row shows in it. */
export interface ListColumn<T> {
  key: string;
  title: ReactNode;
  /** As a grid track: 'minmax(0, 2fr)', 'max-content'. The row's padding comes off the first and last tracks, so
   * a small first column (a box) is max-content, not a fixed width. */
  width?: string;
  /**
   * name: what the row is (it leads where rows stack); text: something to read (it gets its heading as a label
   * where rows stack); controls: buttons or fields, on the right; select: the box that picks the row.
   */
  kind?: 'name' | 'text' | 'controls' | 'select';
  /** Its heading is not shown (a box or buttons say what they are), only read. */
  quietTitle?: boolean;
  cell: (row: T) => ReactNode;
}

/**
 * A list as a table where there is room: columns under their headings, a row each, a row's detail (a form, what
 * it holds) across it. Where there is not (a narrow window, a panel), each row stacks: its name first, the rest
 * under it with their headings, its controls last. Screen readers get a table either way (ARIA roles), whatever
 * the layout. It sits in a settings section's box.
 */
export function ListTable<T>(props: {
  label: string;
  columns: ListColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  rowClass?: (row: T) => string | undefined;
  detail?: (row: T) => ReactNode;
  /** Narrower than this (px), its rows stack: as wide as its columns need side by side, more with more columns. */
  stackBelow?: number;
  /** A class of its own, for what only this list needs (controls that wrap). */
  className?: string;
}) {
  const template = props.columns.map((c) => c.width ?? 'minmax(0, 1fr)').join(' ');
  // Rows that can be picked keep their heading's box where rows stack: it picks them all.
  const selectable = props.columns.some((c) => c.kind === 'select');
  const ref = useRef<HTMLDivElement>(null);
  const [stacked, setStacked] = useState(false);
  const stackBelow = props.stackBelow ?? 860;
  // Its own width, not the window's: the same list stacks in a narrow panel and spreads on a wide page.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setStacked(el.clientWidth > 0 && el.clientWidth < stackBelow);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [stackBelow]);
  return (
    <div
      ref={ref}
      className={`list-table${selectable ? ' has-select' : ''}${stacked ? ' stacked' : ''}${props.className ? ` ${props.className}` : ''}`}
      role="table"
      aria-label={props.label}
      style={{ ['--lt-cols' as string]: template }}
    >
      <div className="lt-row lt-head" role="row">
        {props.columns.map((c) => (
          <div key={c.key} role="columnheader" className={`lt-cell lt-${c.kind ?? 'text'}`}>
            {c.quietTitle ? <span className="sr-only">{c.title}</span> : c.title}
          </div>
        ))}
      </div>
      {props.rows.map((row) => {
        const detail = props.detail?.(row);
        const extra = props.rowClass?.(row);
        return (
          <div key={props.rowKey(row)} className={`lt-row${extra ? ` ${extra}` : ''}`} role="row">
            {props.columns.map((c) => (
              <div key={c.key} role="cell" className={`lt-cell lt-${c.kind ?? 'text'}`} data-label={c.kind === 'text' && typeof c.title === 'string' ? c.title : undefined}>
                {c.cell(row)}
              </div>
            ))}
            {detail ? (
              <div role="cell" aria-colspan={props.columns.length} className="lt-detail">
                {detail}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** On or off, saved when it changes: a switch, named by the label that points at its id. */
export function Switch(props: { id?: string; checked: boolean; onChange: (on: boolean) => void; disabled?: boolean; describedBy?: string }) {
  return (
    <button
      type="button"
      role="switch"
      id={props.id}
      className="switch-btn"
      aria-checked={props.checked}
      aria-describedby={props.describedBy}
      disabled={props.disabled}
      onClick={() => props.onChange(!props.checked)}
    />
  );
}

/** What a setting does at more length than its line, behind an ⓘ beside its name: read when wanted, out of the way otherwise. */
export function InfoTip({ text, about }: { text: string; about: string }) {
  const label = about ? t('common.moreAbout', { name: about }) : t('common.howItWorks');
  return (
    <Popover className="info-tip" title={label} role="dialog" align="start" panelClass="info-panel" label={<Icon icon={Info} />}>
      {() => <p>{text}</p>}
    </Popover>
  );
}

/**
 * Choosing a file, in the app's words and language: the browser's own control says "Choose File" in the
 * browser's language whatever the app's. The real input stays in the page, out of sight but focusable,
 * so keys, screen readers and tests reach it as before; the button and the chosen name are what show.
 */
export function FilePicker({
  label,
  accept,
  file,
  onPick,
  inputRef,
}: {
  /** What the file is for: the field's caption. */
  label: string;
  accept: string;
  /** The file chosen, if any, to show its name. */
  file: File | null;
  onPick: (file: File | null) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const id = useId();
  return (
    <div className="field file-picker">
      <span id={`${id}-caption`}>{label}</span>
      <span className="file-picker-row">
        <input ref={inputRef} id={id} type="file" accept={accept} className="file-picker-input" aria-labelledby={`${id}-caption`} onChange={(e) => onPick(e.target.files?.[0] ?? null)} />
        <label htmlFor={id} className="btn btn-small file-picker-button" aria-hidden="true">
          {file ? t('files.pickAnother') : t('files.pick')}
        </label>
        <span className={`small file-picker-name${file ? '' : ' muted'}`} aria-hidden="true">
          {file ? file.name : t('files.noneChosen')}
        </span>
      </span>
    </div>
  );
}

/**
 * A page or panel with nothing to show yet: what is missing, why, and the one thing to do about it.
 * The same look everywhere, so an empty place reads as a next step and not as something broken. A page that
 * could not be shown (the server unreachable, a dashboard that failed) says so the same way, as an alert.
 */
export function EmptyState({
  title,
  children,
  actions,
  className,
  icon,
  compact,
  level,
  role,
}: {
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
  icon?: LucideIcon;
  /** Inside a panel or section: no page margins, a smaller title (h3). */
  compact?: boolean;
  /** The title's heading level, when it is not the default (2, or 3 when compact): 1 where it is all the page says. */
  level?: 1 | 2 | 3;
  role?: 'alert' | 'status';
}) {
  const Heading = level ? (`h${level}` as const) : compact ? 'h3' : 'h2';
  return (
    <div className={`empty${compact ? ' empty-compact' : ''}${className ? ` ${className}` : ''}`} role={role}>
      {icon && (
        <span className="empty-icon" aria-hidden="true">
          <Icon icon={icon} />
        </span>
      )}
      <div className="empty-text">
        {title && <Heading className="empty-title">{title}</Heading>}
        {children && <div className="muted empty-body">{children}</div>}
        {actions && <div className="row empty-actions">{actions}</div>}
      </div>
    </div>
  );
}

/**
 * A page or section whose data could not be read at all: what went wrong, said
 * out, and a way to try again instead of a dead end.
 */
export function LoadFailed({ error, retry, compact }: { error: string; retry: () => unknown; compact?: boolean }) {
  return (
    <div role="alert">
      <EmptyState
        compact={compact ?? true}
        icon={TriangleAlert}
        title={t('app.loadFailed')}
        actions={
          <button type="button" className="btn" onClick={() => void retry()}>
            {t('common.retry')}
          </button>
        }
      >
        <p>{error}</p>
      </EmptyState>
    </div>
  );
}

/**
 * Data on screen that could not be read again (a reload after a change, a
 * network blip): it stays, forms included, with a note and a way to try again.
 */
/** A read that failed inside a section that keeps its place: the error, with a way to try again. Nothing without one. */
export function RetryError({ error, retry }: { error: string; retry: () => unknown }) {
  return (
    <ErrorText
      action={
        <button type="button" className="btn btn-small" onClick={() => void retry()}>
          {t('common.retry')}
        </button>
      }
    >
      {error}
    </ErrorText>
  );
}

export function StaleNotice({ error, retry }: { error: string; retry: () => unknown }) {
  return (
    <Notice tone="warn">
      {t('app.reloadFailed')} {error}{' '}
      <button type="button" className="btn btn-small" onClick={() => void retry()}>
        {t('common.retry')}
      </button>
    </Notice>
  );
}

/**
 * The assistant is off for the organization. Whoever runs the organization gets the way to turn it on;
 * everyone else learns who can.
 */
export function AssistantOff({ setup }: { setup: string | null }) {
  return (
    <EmptyState
      title={t('chat.off.title')}
      actions={
        setup && (
          <Link href={setup} className="btn btn-primary">
            {t('nav.newTurnOnAssistant')}
          </Link>
        )
      }
    >
      <p>{t(setup ? 'chat.off.bodyAdmin' : 'chat.off.body')}</p>
    </EmptyState>
  );
}

/**
 * A short note in a page. info is neutral (something to know); good says a thing
 * worked; warn is the signal colour, and always comes with its icon.
 */
export function Notice({
  tone = 'info',
  children,
  onClose,
  live = true,
}: {
  tone?: 'info' | 'good' | 'warn';
  children: ReactNode;
  onClose?: (() => void) | undefined;
  /** Read out when it appears (role=status); off for notes that are part of the page. */
  live?: boolean;
}) {
  const glyph = tone === 'warn' ? TriangleAlert : tone === 'good' ? CircleCheck : Info;
  return (
    <div className={`notice ${tone}`} {...(live ? { role: 'status' } : {})}>
      <Icon icon={glyph} className="notice-ico" />
      <div className="notice-body">{children}</div>
      {onClose && (
        <button type="button" className="btn btn-small btn-ghost notice-close" onClick={onClose} aria-label={t('common.dismiss')}>
          ×
        </button>
      )}
    </div>
  );
}

/** An amount in US dollars, in the interface language. */
export function formatUsd(usd: number): string {
  return new Intl.NumberFormat(currentLanguage(), { style: 'currency', currency: 'USD', maximumFractionDigits: usd < 10 ? 2 : 0 }).format(usd);
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(currentLanguage(), { dateStyle: 'medium', timeStyle: 'short' });
}

/** How often something runs, from its minutes: every 15 minutes, every 6 hours, every day. */
export function formatEvery(minutes: number): string {
  if (minutes < 60) return t('ext.every.minutes', { n: minutes });
  if (minutes === 60) return t('ext.every.hours.one');
  if (minutes < 1440) return t('ext.every.hours.other', { n: minutes / 60 });
  return t('ext.every.day');
}

/**
 * A day, without the time, in the interface language. A day written alone (YYYY-MM-DD) is that day wherever the
 * browser is: read as midnight UTC, it would show as the day before west of Greenwich. A moment shows the day it is
 * here.
 */
export function formatDay(iso: string): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  return new Date(iso).toLocaleDateString(currentLanguage(), day ? { dateStyle: 'medium', timeZone: 'UTC' } : { dateStyle: 'medium' });
}

/** Choice of interface language, remembered in this browser. */
export function LanguageSelect({ className }: { className?: string }) {
  return (
    <label className={className}>
      <span className="sr-only">{t('nav.language')}</span>
      <select value={currentLanguage()} onChange={(e) => void pickLanguage(e.target.value as Language)}>
        {(Object.keys(LANGUAGES) as Language[]).map((code) => (
          <option key={code} value={code} lang={code}>
            {LANGUAGES[code]}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The result of an invitation: sent by email, or a link to pass on. */
export function DeliveryNote({ delivery, onClose }: { delivery: InvitationSent; onClose: () => void }) {
  // A link to pass on is not a warning: it is what the person asked for when there is no email.
  return (
    <Notice tone={delivery.sent ? 'good' : 'info'} onClose={onClose}>
      {delivery.sent ? (
        <p>{t('invite.delivery.sent', { email: delivery.email })}</p>
      ) : (
        <div className="stack">
          <p>{t('invite.delivery.link', { email: delivery.email, date: formatDate(delivery.expires_at) })}</p>
          <div className="code-row">
            <code>{delivery.url}</code>
            <CopyButton text={delivery.url ?? ''} />
          </div>
        </div>
      )}
    </Notice>
  );
}

/** What a page shows while it, or its data, loads: a small turning ring and the words. */
export function PageLoading() {
  return (
    <div className="center page-loading" role="status">
      <span className="spinner" aria-hidden="true" />
      <span>{t('app.loading')}</span>
    </div>
  );
}

/**
 * A page that fails while drawing shows what happened and a way out, instead
 * of leaving the whole app blank. It resets when the person goes to another page.
 */
export class PageErrorBoundary extends Component<{ children: ReactNode; resetKey: string }, { error: Error | null; key: string }> {
  override state: { error: Error | null; key: string } = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  static getDerivedStateFromProps(props: { resetKey: string }, state: { error: Error | null; key: string }) {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[page]', error, info.componentStack);
  }

  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <section className="page">
        <div className="empty" role="alert">
          <h2>{t('app.crash.title')}</h2>
          <p className="muted">{t('app.crash.body')}</p>
          <p>
            <button type="button" className="btn btn-primary" onClick={() => location.reload()}>
              {t('app.crash.reload')}
            </button>
          </p>
        </div>
      </section>
    );
  }
}

/** A Lucide icon: decorative, so screen readers skip it (the button or link next to it carries the words). */
export function Icon({ icon: Glyph, className }: { icon: LucideIcon; className?: string }) {
  return <Glyph aria-hidden="true" focusable="false" {...(className ? { className } : {})} />;
}

/** The box that scrolls el: the page sheet inside the app, the window elsewhere (a shared dashboard). */
export function scrollParent(el: Element): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if (y === 'auto' || y === 'scroll') return p;
  }
  return null;
}

/** Scrolls what holds el so that a point now at y (from the top of the window) comes to the top. */
export function scrollToPoint(el: Element, y: number) {
  const behavior: ScrollBehavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  const box = scrollParent(el);
  if (box) box.scrollTo({ top: Math.max(box.scrollTop + y - box.getBoundingClientRect().top, 0), behavior });
  else window.scrollTo({ top: Math.max(window.scrollY + y, 0), behavior });
}

/** Initials for an avatar: first letters of the first two words. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? '')).toUpperCase() || '?';
}

/**
 * What a panel holds that is drawn: a menu may keep items only a narrow screen shows (a dashboard's More holds
 * Comments and Share when its header has no room for them), and the keyboard never stops on one hidden.
 * A browser without checkVisibility counts them all.
 */
function shownIn(root: HTMLElement | null, selector: string): HTMLElement[] {
  return Array.from(root?.querySelectorAll<HTMLElement>(selector) ?? []).filter((el) => (typeof el.checkVisibility === 'function' ? el.checkVisibility() : true));
}

/** A menu's items the keyboard stops on: those that can be chosen. */
export const MENU_ITEMS = '[role^="menuitem"]:not(:disabled):not([aria-disabled="true"])';

/**
 * The keys of a menu (WAI-ARIA's menu pattern): the arrows go along its items, round its ends; Home and End to the
 * first and the last; a letter to the next item whose name starts with it. A field in the menu keeps its own keys
 * but the arrows.
 */
export function moveInMenu(e: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'target' | 'preventDefault'>, items: HTMLElement[]): void {
  if (!items.length) return;
  const at = items.indexOf(document.activeElement as HTMLElement);
  const field = e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable="true"]');
  let next: number | null = null;
  if (e.key === 'ArrowDown') next = (at + 1) % items.length;
  else if (e.key === 'ArrowUp') next = at < 0 ? items.length - 1 : (at - 1 + items.length) % items.length;
  else if (field) return;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = items.length - 1;
  else if (e.key.length === 1 && e.key.trim() && !e.altKey && !e.ctrlKey && !e.metaKey) {
    const letter = e.key.toLocaleLowerCase();
    for (let i = 1; i <= items.length && next === null; i++) {
      const j = (at + i + items.length) % items.length;
      if ((items[j]!.textContent ?? '').trim().toLocaleLowerCase().startsWith(letter)) next = j;
    }
    if (next === null) return;
  } else return;
  e.preventDefault();
  items[next]?.focus();
}

/** The room a floating panel keeps from the edge that would cut it off. */
const PANEL_EDGE = 8;
/** The space between a button and its panel (styles.css: .pop-panel.side-below). */
const PANEL_GAP = 6;
/** Below this height a panel is not made shorter: it would show too little to use. */
const PANEL_MIN_HEIGHT = 120;

/** Which side of its button a panel opened on. */
export type PanelSide = 'below' | 'above';

/**
 * Keeps a floating panel inside the boxes around it that cut off what spills out of them (the chat, a side panel,
 * a scrolling page) and inside the window, as it opens from its button:
 * - sideways, moved in from the edge it would go past, and narrowed if it is wider than the room;
 * - up and down, when what would cut it off below does not scroll (the chat, a side panel, a sheet): below its
 *   button when it fits there, else on the side with more room (`side` keeps the side chosen when it first opened,
 *   so it does not jump while what it holds changes), and never taller than that side's room. In a page that
 *   scrolls it stays below, as it was: the page scrolls to the rest, and above its button the page's sticky head
 *   would cover it.
 * Returns the side it is on.
 */
export function keepInside(el: HTMLElement, side?: PanelSide): PanelSide {
  const style = el.style;
  style.translate = '';
  style.maxWidth = '';
  style.maxHeight = '';
  style.overflowY = '';
  style.top = '';
  style.bottom = '';
  let left = 0;
  let top = 0;
  let right = document.documentElement.clientWidth;
  let bottom = document.documentElement.clientHeight;
  // Whether the box that ends the room below scrolls (a page), or cuts off for good (the chat).
  let scrolls = false;
  for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
    const css = getComputedStyle(box);
    const clipsX = css.overflowX !== 'visible';
    const clipsY = css.overflowY !== 'visible';
    if (!clipsX && !clipsY) continue;
    const r = box.getBoundingClientRect();
    if (clipsX) {
      left = Math.max(left, r.left + box.clientLeft);
      right = Math.min(right, r.left + box.clientLeft + box.clientWidth);
    }
    if (clipsY) {
      top = Math.max(top, r.top + box.clientTop);
      const end = r.top + box.clientTop + box.clientHeight;
      if (end <= bottom) {
        bottom = end;
        scrolls = css.overflowY === 'auto' || css.overflowY === 'scroll';
      }
    }
  }

  const width = right - left - 2 * PANEL_EDGE;
  if (width > 0) {
    if (el.getBoundingClientRect().width > width) style.maxWidth = `${width}px`;
    const r = el.getBoundingClientRect();
    // One that already fits stays beside its button; one cut off comes in, a little away from the edge.
    const shift = r.left < left ? left + PANEL_EDGE - r.left : r.right > right ? right - PANEL_EDGE - r.right : 0;
    if (shift) style.translate = `${Math.round(shift)}px 0`;
  }

  const anchor = el.parentElement?.getBoundingClientRect();
  if (!anchor || scrolls) return 'below';
  const height = el.getBoundingClientRect().height;
  const below = bottom - anchor.bottom - PANEL_GAP - PANEL_EDGE;
  const above = anchor.top - top - PANEL_GAP - PANEL_EDGE;
  const chosen: PanelSide = side ?? (height > below && above > below ? 'above' : 'below');
  if (chosen === 'above') {
    style.top = 'auto';
    style.bottom = `calc(100% + ${PANEL_GAP}px)`;
  }
  const room = chosen === 'above' ? above : below;
  if (height > room && room >= PANEL_MIN_HEIGHT) {
    style.maxHeight = `${Math.floor(room)}px`;
    style.overflowY = 'auto';
  }
  return chosen;
}

/**
 * A button that opens a floating panel (a menu, a small form). The panel closes with Esc,
 * a click outside it, or when an item asks to; focus goes back to the button.
 */
export function Popover(props: {
  label: ReactNode;
  /** Tooltip, and accessible name when the label is only an icon. */
  title?: string;
  /** Accessible name, when it should differ from the tooltip (or there is none); null: named by what it shows (its label), as voice control expects. */
  ariaLabel?: string | null;
  className?: string;
  /** Where the panel opens, below the button: from its start or its end. */
  align?: 'start' | 'end';
  panelClass?: string;
  role?: 'menu' | 'dialog';
  /** The panel's accessible name, when its button's would not say what it holds; else it is named by its button. */
  panelLabel?: string;
  disabled?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const menu = (props.role ?? 'menu') === 'menu';
  const close = useCallback(() => {
    setOpen(false);
    button.current?.focus();
  }, []);

  // The panel stays inside what would cut it off (a side panel, the chat, the window), before it is painted; and
  // again when the window changes size, or what it holds changes (a list that came in), on the side it opened on.
  useLayoutEffect(() => {
    const el = panel.current;
    if (!open || !el) return;
    const side = keepInside(el);
    let frame = 0;
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => keepInside(el, side));
    };
    const changed = new MutationObserver(fit);
    changed.observe(el, { childList: true, subtree: true, characterData: true });
    window.addEventListener('resize', fit);
    return () => {
      cancelAnimationFrame(frame);
      changed.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      // A question the panel asked (replace this view?) sits over it: answering it leaves the panel open.
      const over = e.target instanceof Element ? e.target.closest('[aria-modal="true"]') : null;
      if (over && wrap.current && !over.contains(wrap.current)) return;
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab' && menu && wrap.current?.contains(document.activeElement)) {
        // Tab leaves a menu: from its button, so the focus goes on to what follows it.
        setOpen(false);
        button.current?.focus();
      }
    };
    // A click in the dashboard's frame never reaches this page, only takes its focus: that closes any panel.
    // Another window taking it closes a menu; a small form stays as it was, for when the person comes back.
    const onBlur = () => {
      if (menu || document.activeElement instanceof HTMLIFrameElement) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    // The first item takes the focus, so the keyboard can go on from there: unless the person already went into
    // the panel (a field clicked before the next frame, on a slow machine), whose focus is left where they put it.
    requestAnimationFrame(() => {
      if (wrap.current?.querySelector('.pop-panel')?.contains(document.activeElement)) return;
      shownIn(wrap.current, '.pop-panel [role^="menuitem"], .pop-panel input, .pop-panel button')[0]?.focus();
    });
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
    };
  }, [open, close, menu]);
  useEscapeLayer(open, close);

  const onPanelKey = (e: ReactKeyboardEvent) => {
    if (menu) moveInMenu(e, shownIn(wrap.current, `.pop-panel ${MENU_ITEMS}`));
  };

  return (
    <div className="pop" ref={wrap}>
      <button
        ref={button}
        id={`${id}-button`}
        type="button"
        className={props.className ?? 'btn'}
        aria-haspopup={props.role ?? 'menu'}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        title={props.title}
        aria-label={props.ariaLabel === null ? undefined : (props.ariaLabel ?? props.title)}
        disabled={props.disabled}
        onClick={() => setOpen((v) => !v)}
      >
        {props.label}
      </button>
      {open && (
        <div
          ref={panel}
          id={id}
          className={`pop-panel ${props.panelClass ?? 'menu'} align-${props.align ?? 'end'} side-below`}
          role={props.role ?? 'menu'}
          // A menu or a small form has a name: its own, or its button's.
          aria-label={props.panelLabel}
          aria-labelledby={props.panelLabel ? undefined : `${id}-button`}
          onKeyDown={onPanelKey}
        >
          {props.children(close)}
        </div>
      )}
    </div>
  );
}

/**
 * A dialog drawn at the end of the document, outside the page that opens it: no
 * container, transform or overflow of that page can trap or clip it, and it is
 * above every layer (--z-modal).
 */
export function OnTop({ children }: { children: ReactNode }) {
  return createPortal(children, document.body);
}

/** Whether this is an Apple computer, whose shortcuts use ⌘ rather than Ctrl. */
export function isApple(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/** A shortcut as this computer writes it: "⌘K" on a Mac, "Ctrl K" elsewhere. */
export function shortcutLabel(key: string): string {
  return isApple() ? `⌘${key.toUpperCase()}` : `Ctrl ${key.toUpperCase()}`;
}

/**
 * Where a page sits: its parents as links and the page itself last, the same
 * on every page (a list in a named navigation, chevrons between).
 */
export function Breadcrumbs({ items }: { items: { label: string; href?: string | undefined }[] }) {
  return (
    <nav className="crumbs" aria-label={t('dash.crumbs')}>
      <ol>
        {items.map((item, i) => {
          const last = i === items.length - 1;
          return (
            <li key={`${i}-${item.label}`}>
              {i > 0 && <ChevronRight className="lucide" aria-hidden="true" />}
              {item.href && !last ? (
                <Link href={item.href}>{item.label}</Link>
              ) : (
                <span aria-current={last ? 'page' : undefined} className="ellipsis">
                  {item.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
