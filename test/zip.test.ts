import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ZipReader, zipFiles } from '../src/zip.js';

/** Zip archives: read as another program wrote them, and refused where they are damaged or not of the kinds read here. */

/**
 * Written by Python's zipfile to a pipe, which cannot go back: the size and the checksum of each entry come after it
 * (data descriptors), and before it there are zeros. It has a folder, an entry stored as it is, two packed, a name
 * in UTF-8, an empty file and a comment at the end.
 */
const FROM_PYTHON = Buffer.from(
  'UEsDBBQACAAAAIMYIlwAAAAAAAAAAAAAAAAHAAAAZm9sZGVyL1BLBwgAAAAAAAAAAAAAAABQSwMEFAAIAAAAgxgiXAAAAAAAAAAAAAAAABEAAABmb2xkZXIvc3RvcmVkLnR4dGFzIGl0IGlzUEsHCL' +
  'MkTpYIAAAACAAAAFBLAwQUAAgACACDGCJcAAAAAAAAAAAAAAAAEQAAAGZvbGRlci9wYWNrZWQudHh0S0xPzMxTSMxLUUiEsEb5o3w68gFQSwcIkM445BQAAACAAgAAUEsDBBQACAgIAIMYIlwAAAAA' +
  'AAAAAAAAAAAQAAAAaW5mb3JtZS1hw7FvLnR4dCtOPbwxMQcAUEsHCKuEIPUIAAAABgAAAFBLAwQUAAgACACDGCJcAAAAAAAAAAAAAAAACQAAAGVtcHR5LnR4dAMAUEsHCAAAAAACAAAAAAAAAFBLAQ' +
  'IUAxQACAAAAIMYIlwAAAAAAAAAAAAAAAAHAAAAAAAAAAAAAACAAQAAAABmb2xkZXIvUEsBAhQDFAAIAAAAgxgiXLMkTpYIAAAACAAAABEAAAAAAAAAAAAAAIABNQAAAGZvbGRlci9zdG9yZWQudHh0' +
  'UEsBAhQDFAAIAAgAgxgiXJDOOOQUAAAAgAIAABEAAAAAAAAAAAAAAIABfAAAAGZvbGRlci9wYWNrZWQudHh0UEsBAhQDFAAICAgAgxgiXKuEIPUIAAAABgAAABAAAAAAAAAAAAAAAIABzwAAAGluZm' +
  '9ybWUtYcOxby50eHRQSwECFAMUAAgACACDGCJcAAAAAAIAAAAAAAAACQAAAAAAAAAAAAAAgAEVAQAAZW1wdHkudHh0UEsFBgAAAAAFAAUAKAEAAE4BAAAXAG1hZGUgYnkgYW5vdGhlciBwcm9ncmFt',
  'base64',
);

const errors = { damaged: () => new Error('damaged'), tooLarge: () => new Error('too large'), zip64: () => new Error('zip64'), encrypted: () => new Error('encrypted') };
const open = (buf: Buffer, budget = 1_000_000) => new ZipReader(buf, { budget, maxEntries: 100, errors });
const text = (zip: ZipReader, name: string) => zip.get(name)?.toString('utf8');

/** Where a record of the central directory starts, by its place. */
const central = (buf: Buffer, n: number) => {
  let at = buf.readUInt32LE(buf.lastIndexOf('PK\u0005\u0006') + 16);
  for (let i = 0; i < n; i++) at += 46 + buf.readUInt16LE(at + 28) + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  return at;
};
const changed = (buf: Buffer, change: (copy: Buffer) => void) => {
  const copy = Buffer.from(buf);
  change(copy);
  return copy;
};

describe('a zip another program wrote', () => {
  it('is read whole, with the sizes it only knew after each entry', () => {
    const zip = open(FROM_PYTHON);
    expect(zip.names()).toEqual(['folder/', 'folder/stored.txt', 'folder/packed.txt', 'informe-año.txt', 'empty.txt']);
    expect(text(zip, 'folder/stored.txt')).toBe('as it is');
    expect(text(zip, 'folder/packed.txt')).toBe('again and again '.repeat(40));
    expect(text(zip, 'informe-año.txt')).toBe('señal');
    expect(text(zip, 'empty.txt')).toBe('');
    expect(zip.get('not there')).toBeUndefined();
  });

  it('is refused when it is cut, changed, encrypted, packed another way or larger than said', () => {
    expect(() => open(FROM_PYTHON.subarray(0, 300))).toThrow('damaged');
    expect(() => open(Buffer.from('not a zip'))).toThrow('damaged');
    // One letter of what is stored: its checksum says so.
    const stored = FROM_PYTHON.indexOf('as it is');
    expect(() => open(changed(FROM_PYTHON, (b) => (b[stored] = 0x41))).get('folder/stored.txt')).toThrow('damaged');
    expect(() => open(changed(FROM_PYTHON, (b) => b.writeUInt16LE(b.readUInt16LE(central(b, 1) + 8) | 1, central(b, 1) + 8)))).toThrow('encrypted');
    // Method 14 (LZMA).
    expect(() => open(changed(FROM_PYTHON, (b) => b.writeUInt16LE(14, central(b, 1) + 10))).get('folder/stored.txt')).toThrow('damaged');
    // A zip with the 64-bit extension writes this instead of its number of entries.
    expect(() => open(changed(FROM_PYTHON, (b) => b.writeUInt16LE(0xffff, b.lastIndexOf('PK\u0005\u0006') + 10)))).toThrow('zip64');
    // 640 bytes unpacked: the budget counts what comes out, not what the archive says.
    expect(() => open(FROM_PYTHON, 600).get('folder/packed.txt')).toThrow('too large');
    expect(() => new ZipReader(FROM_PYTHON, { budget: 1_000_000, maxEntries: 4, errors })).toThrow('damaged');
  });
});

describe('a zip written here', () => {
  const made = new Date(Date.UTC(2026, 0, 2, 3, 4, 6));
  const files = [{ path: 'a/ñ.txt', text: 'hola '.repeat(500) }, { path: 'b.bin', data: Buffer.from([0, 1, 2, 255]) }, { path: 'empty.txt', text: '' }];

  it('comes back as it was, and the same files and date make the same bytes', () => {
    const zip = open(zipFiles(files, made));
    expect(zip.names()).toEqual(['a/ñ.txt', 'b.bin', 'empty.txt']);
    expect(text(zip, 'a/ñ.txt')).toBe('hola '.repeat(500));
    expect([...zip.get('b.bin')!]).toEqual([0, 1, 2, 255]);
    expect(zipFiles(files, made).equals(zipFiles(files, made))).toBe(true);
  });

  it('says of each file what programs that read it need: names in UTF-8, deflate, checksum, sizes and time', () => {
    const buf = zipFiles(files, made);
    const at = central(buf, 0);
    expect(buf.readUInt16LE(at + 8)).toBe(0x0800);
    expect(buf.readUInt16LE(at + 10)).toBe(8);
    // 03:04:06 on 2 January 2026, as MS-DOS writes them.
    expect([buf.readUInt16LE(at + 12), buf.readUInt16LE(at + 14)]).toEqual([(3 << 11) | (4 << 5) | 3, (46 << 9) | (1 << 5) | 2]);
    expect(buf.readUInt32LE(at + 16)).toBe(crc32('hola '.repeat(500)));
    expect(buf.readUInt32LE(at + 24)).toBe(2500);
  });
});
