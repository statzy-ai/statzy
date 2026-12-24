import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';

/**
 * Data compressed and opened by the threads of Node's pool, off the main one.
 * The work goes a step at a time, each as long as its output buffer (16 KB by
 * default), and after each one the main thread has to take its turn: 12 MB of
 * rows are 750 turns, and on a busy server a turn takes a couple of
 * milliseconds. Steps as large as the data asks for, up to 1 MB, leave a dozen.
 */
const SMALL = 16 * 1024;
const LARGE = 1024 * 1024;
const step = (expected: number) => Math.min(LARGE, Math.max(SMALL, expected));

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

export const pack = (text: string): Promise<Buffer> => gzipAsync(text, { chunkSize: step(text.length / 4) });

/** Opens what was compressed. Past maxBytes it is refused, before it takes that memory. */
export const open = (packed: Uint8Array, maxBytes?: number): Promise<Buffer> =>
  gunzipAsync(packed, { chunkSize: step(packed.byteLength * 8), ...(maxBytes === undefined ? {} : { maxOutputLength: maxBytes }) });
