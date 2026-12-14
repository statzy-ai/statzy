import { FRAME_DATA_FILE, FRAME_FONT, FRAME_SCRIPT, FRAME_STYLE, FRAME_VERSION } from '../../src/shared/frame-files';
import { FRAME_MAX_FILES } from '../../src/shared/limits';
import type { ToFrameMessage } from '../../src/shared/frame-protocol';

/**
 * What a dashboard frame needs to start: the chart library, the frame's own
 * script, the plugins, the frame's stylesheet and the fonts most pages use.
 * The frame cannot use the browser's cache (it has an opaque origin), so it
 * asks this page for them. Each one is fetched once per version, through this
 * page's cache, and kept for every frame that follows: a dashboard, a shared
 * link, each chart of an analysis. Fonts the app itself uses come from the
 * same files, so most are already here.
 *
 * The frame's policy allows each script by the hash of its text, so what is
 * posted can only run if it is exactly the file the server named. The frame
 * runs page code, so the page fetches only what it put in the frame's address:
 * the plugins it named and the team's components it named, never another.
 *
 * A plugin's data file (a map's geography) is asked for apart, when a
 * component draws with it: only a file a manifest names (the server's
 * /plugin-files/ address), of a plugin named in the frame's address.
 */

/**
 * Sends a frame one of the protocol's messages. The frame has an opaque origin, so the target origin cannot be named:
 * the message goes to this frame's window only.
 */
export function toFrame(frame: Window | null | undefined, message: ToFrameMessage): void {
  frame?.postMessage(message, '*');
}

/** A file's text, by its path: only its latest version is kept, so a frame naming many versions keeps none of them for good. */
const texts = new Map<string, { v: string; text: Promise<string> }>();
const bytes = new Map<string, Promise<ArrayBuffer>>();

/** Besides the frame's files (src/shared/frame-files.ts), the team's own components (src/http/static.ts names the same addresses): fetched with this page's session or a share's key. */
const OWN_COMPONENTS =
  /^\/api\/(components\/own\/(draft|published|pt-x-[a-z][a-z0-9-]{1,40}\/\d{1,6})|shared\/[A-Za-z0-9_-]{8,100}\/components|team-shares\/[0-9a-f-]{36}\/components)\.js$/;
const MAX_FILES = FRAME_MAX_FILES;

function fetchedFont(address: string): Promise<ArrayBuffer> {
  let hit = bytes.get(address);
  if (!hit) {
    hit = fetch(address, { credentials: 'same-origin' }).then((res) => {
      if (!res.ok) throw new Error(`${address}: ${res.status}`);
      return res.arrayBuffer();
    });
    hit.catch(() => bytes.delete(address));
    bytes.set(address, hit);
  }
  return hit;
}

function fetchedText({ src, v }: { src: string; v: string }): Promise<string> {
  const kept = texts.get(src);
  if (kept?.v === v) return kept.text;
  // The version in the address makes each one a file the browser keeps for good.
  const address = `${src}?v=${encodeURIComponent(v)}`;
  const text = fetch(address, { credentials: 'same-origin' }).then((res) => {
    if (!res.ok) throw new Error(`${address}: ${res.status}`);
    return res.text();
  });
  text.catch(() => {
    if (texts.get(src)?.text === text) texts.delete(src);
  });
  texts.set(src, { v, text });
  return text;
}

/**
 * What the page put in a frame's address (frameAddress): the plugins it loads (core always, as the server's /frame
 * loads it) and the script of the team's components.
 */
function namedIn(address: string): { plugins: Set<string>; components: string | null } {
  const query = new URL(address, 'http://frame.invalid').searchParams;
  return { plugins: new Set(['core', ...(query.get('plugins') ?? '').split(',').filter(Boolean)]), components: query.get('components') };
}

/** A script this frame may have: the platform's, one of the plugins named in its address, or the components named there. */
function mayHave(src: string, named: { plugins: Set<string>; components: string | null }): boolean {
  const plugin = /^\/plugins\/([^/]+)\//.exec(src)?.[1];
  if (plugin !== undefined) return named.plugins.has(plugin);
  if (OWN_COMPONENTS.test(src)) return src === named.components;
  return true;
}

function isVersioned(item: unknown, pattern: RegExp): item is { src: string; v: string } {
  const src = (item as { src?: unknown } | null)?.src;
  const v = (item as { v?: unknown } | null)?.v;
  return typeof src === 'string' && typeof v === 'string' && pattern.test(src) && !src.includes('..') && FRAME_VERSION.test(v);
}

/**
 * Answers a frame that asks for what it needs: its scripts to start, or a data
 * file a component draws with. `address` is the frame's own (its iframe's
 * src): only what it names is fetched. True when the message was such a
 * request (handled, or ignored because it named something else: the frame
 * then loads its scripts by address after a moment, or says the file is
 * missing).
 */
export function answerFrameRequest(msg: unknown, frame: Window, address: string): boolean {
  if (msg && typeof msg === 'object' && (msg as { type?: unknown }).type === 'file-needed') {
    answerFileRequest(msg as { id?: unknown; src?: unknown; v?: unknown }, frame, address);
    return true;
  }
  if (!msg || typeof msg !== 'object' || (msg as { type?: unknown }).type !== 'scripts-needed') return false;
  const { scripts, style, fonts } = msg as { scripts?: unknown; style?: unknown; fonts?: unknown };
  if (!Array.isArray(scripts) || scripts.length === 0 || scripts.length > MAX_FILES || !scripts.every((s) => isVersioned(s, FRAME_SCRIPT) || isVersioned(s, OWN_COMPONENTS))) return true;
  const named = namedIn(address);
  if (!scripts.every((s: { src: string }) => mayHave(s.src, named))) return true;
  // A frame of an older server asks for scripts only.
  const css = style === undefined || style === null ? null : isVersioned(style, FRAME_STYLE) ? style : undefined;
  const faces = fonts === undefined ? [] : Array.isArray(fonts) && fonts.length <= MAX_FILES && fonts.every((f) => typeof f === 'string' && FRAME_FONT.test(f)) ? (fonts as string[]) : undefined;
  if (css === undefined || faces === undefined) return true;
  Promise.all([
    Promise.all(scripts.map((s: { src: string; v: string }) => fetchedText(s))),
    css ? fetchedText(css) : Promise.resolve(null),
    // Font files carry a hash in their names: the address alone is their version.
    Promise.all(faces.map((src) => fetchedFont(src))),
  ]).then(
    ([all, text, buffers]) => toFrame(frame, { type: 'scripts', texts: all, ...(text !== null ? { css: text, fonts: buffers } : {}) }),
    // Something could not be fetched: the frame loads everything by address after a moment.
    () => undefined,
  );
  return true;
}

/** A data file for a component, by its request's number: its text, or why it could not be had. */
function answerFileRequest({ id, src, v }: { id?: unknown; src?: unknown; v?: unknown }, frame: Window, address: string) {
  if (typeof id !== 'number' || !Number.isSafeInteger(id)) return;
  const reply = (body: { text: string } | { error: string }) => toFrame(frame, { type: 'file', id, ...body });
  const plugin = typeof src === 'string' ? FRAME_DATA_FILE.exec(src)?.[1] : undefined;
  if (plugin === undefined || typeof v !== 'string' || !FRAME_VERSION.test(v) || !namedIn(address).plugins.has(plugin)) {
    reply({ error: 'not a file of this frame' });
    return;
  }
  fetchedText({ src: src as string, v }).then(
    (text) => reply({ text }),
    (err: unknown) => reply({ error: err instanceof Error ? err.message : String(err) }),
  );
}
