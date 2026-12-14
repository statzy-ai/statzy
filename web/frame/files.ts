/**
 * Plugins' data files (a map's geography). The frame's page lists them by name, with their address and version
 * (src/http/static.ts); the frame cannot fetch (its policy allows no connections), so it asks its parent for one
 * when a component draws with it, the way it asks for the chart library. Each file is asked for once and parsed
 * once per frame: every component that reads it gets the same object.
 */

import type { FrameFile, FromFrameMessage, ToFrameType } from '../../src/shared/frame-protocol.js';

type Listed = FrameFile;

/** How long a file may take to arrive: a parent of an older version never answers. */
const WAIT_MS = 20_000;

let listed: Map<string, Listed> | null = null;
const loaded = new Map<string, Promise<unknown>>();
const waiting = new Map<number, { resolve: (text: string) => void; reject: (err: Error) => void }>();
let asked = 0;

/** The data files the frame's page names, by name. */
function list(): Map<string, Listed> {
  if (listed) return listed;
  listed = new Map();
  try {
    const boot = JSON.parse(document.getElementById('pt-boot')?.textContent ?? 'null') as { files?: unknown } | null;
    for (const f of Array.isArray(boot?.files) ? (boot.files as unknown[]) : []) {
      const { name, src, v } = (f ?? {}) as { name?: unknown; src?: unknown; v?: unknown };
      if (typeof name === 'string' && typeof src === 'string' && typeof v === 'string') listed.set(name, { src, v });
    }
  } catch {
    // A page without the list has no files.
  }
  return listed;
}

window.addEventListener('message', (e: MessageEvent) => {
  if (e.source !== window.parent) return;
  const d = e.data as { type?: ToFrameType; id?: unknown; text?: unknown; error?: unknown } | null;
  if (d?.type !== 'file' || typeof d.id !== 'number') return;
  const request = waiting.get(d.id);
  if (!request) return;
  waiting.delete(d.id);
  if (typeof d.text === 'string') request.resolve(d.text);
  else request.reject(new Error(typeof d.error === 'string' ? d.error : 'no answer'));
});

/** The text of a listed file, from the parent. */
function ask(file: Listed): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const id = ++asked;
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new Error('no answer'));
    }, WAIT_MS);
    waiting.set(id, {
      resolve: (text) => {
        clearTimeout(timer);
        resolve(text);
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      },
    });
    window.parent.postMessage({ type: 'file-needed', id, src: file.src, v: file.v } satisfies FromFrameMessage, '*');
  });
}

/** A data file's contents, parsed; fails with the reason when the page has no such file or it cannot be had. */
export function dataFile(name: string): Promise<unknown> {
  const hit = loaded.get(name);
  if (hit) return hit;
  const file = typeof name === 'string' ? list().get(name) : undefined;
  if (!file) return Promise.reject(new Error(`no data file named "${String(name)}"`));
  const parsed = ask(file).then((text) => JSON.parse(text) as unknown);
  loaded.set(name, parsed);
  // One that failed is asked for again by the next component that needs it.
  parsed.catch(() => {
    if (loaded.get(name) === parsed) loaded.delete(name);
  });
  return parsed;
}
