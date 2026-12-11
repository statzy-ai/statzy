/**
 * Which files of an upload make a page, shared by the server, which checks
 * every file, and the web app, which leaves out the same files before it
 * measures and sends them (a folder's .git would otherwise count against the
 * page's size).
 */

export const PAGE_LIMITS = {
  files: 200,
  /** All the files together, unpacked. */
  bytes: 10 * 1024 * 1024,
  file: 5 * 1024 * 1024,
  sites: 10,
  /** Characters of a file's path inside the page. */
  path: 200,
} as const;

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  map: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
};

/** The type a page's file is served with, by its extension; null for kinds a page cannot carry. */
export function pageFileType(path: string): string | null {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  return ext && Object.hasOwn(TYPES, ext) ? TYPES[ext]! : null;
}

/** duplicate: another file has the same path once both are cleaned (index.html and ./index.html, a\b.js and a/b.js). */
export type SkipReason = 'type' | 'too_large' | 'hidden' | 'path' | 'duplicate';

/**
 * A file's path inside the page, as an address names it: forward slashes, no
 * leading slash, no "." or ".." steps and nothing an address would read
 * otherwise. Null when it cannot be one.
 */
export function cleanPath(raw: string): string | null {
  const parts = raw.replace(/\\/g, '/').split('/').filter((p) => p !== '' && p !== '.');
  if (!parts.length || parts.some((p) => p === '..')) return null;
  const path = parts.join('/');
  // Characters an address reads as something else (a query, a fragment, an escape) or that no system names a file with.
  if (path.length > PAGE_LIMITS.path || /[\u0000-\u001f\u007f?#%\\"<>|*:]/.test(path)) return null;
  return path;
}

/** A dot file or a folder of a system (.DS_Store, __MACOSX, .git): not part of the page. */
export const hiddenPath = (path: string): boolean => path.split('/').some((p) => p.startsWith('.') || p === '__MACOSX');

/** Why a file at a cleaned path is not part of a page by its path alone (hidden, or a kind a page cannot carry), or null. */
export function pathSkip(path: string): 'hidden' | 'type' | null {
  if (hiddenPath(path)) return 'hidden';
  return pageFileType(path) ? null : 'type';
}
