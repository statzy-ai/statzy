import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { open, pack } from '../src/gzip.js';

describe('data compressed and opened off the main thread', () => {
  it('comes back as it was, whatever its size', async () => {
    for (const text of ['', 'á€😀', 'x'.repeat(200_000), JSON.stringify(Array.from({ length: 60_000 }, (_, i) => [`campaign_${i % 97}`, i * 7.31]))]) {
      expect((await open(await pack(text))).toString('utf8') === text).toBe(true);
    }
  });

  it('is refused past its limit, and when it is not compressed data', async () => {
    const packed = gzipSync(Buffer.alloc(3 * 1024 * 1024, 0x20));
    expect((await open(packed, 3 * 1024 * 1024)).length).toBe(3 * 1024 * 1024);
    await expect(open(packed, 2 * 1024 * 1024)).rejects.toThrow();
    await expect(open(Buffer.from('not gzip'))).rejects.toThrow();
  });
});
