import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FROM_FRAME, frameMessage, TO_FRAME } from '../../../src/shared/frame-protocol';

/**
 * The frame's messages are named once (src/shared/frame-protocol.ts): every
 * one the runtime sends or answers is there, so a new one cannot be added on
 * one side only.
 */
describe('the frame protocol', () => {
  const runtime = readFileSync('web/frame/runtime.ts', 'utf8');
  // Data files are asked for, and answered, in a module of their own.
  const files = readFileSync('web/frame/files.ts', 'utf8');
  const sent = new Set([...`${runtime}${files}`.matchAll(/\btype: '([a-z-]+)'/g)].map((m) => m[1]!));
  const answered = new Set([...runtime.matchAll(/control\?\.type === '([a-z-]+)'/g)].map((m) => m[1]!));
  // scripts and render come before the control messages, in their own branches; file in files.ts.
  answered.add('scripts');
  answered.add('render');
  for (const m of files.matchAll(/\.type !== '([a-z-]+)'/g)) answered.add(m[1]!);

  it('names every message the runtime sends', () => {
    expect([...sent].filter((t) => !(FROM_FRAME as readonly string[]).includes(t))).toEqual([]);
  });

  it('names every message the runtime answers, and nothing it does not', () => {
    expect([...answered].sort()).toEqual([...TO_FRAME].sort());
  });

  it('tells a message of the protocol from anything else', () => {
    expect(frameMessage({ type: 'height', height: 3 })).toEqual({ type: 'height', fields: { type: 'height', height: 3 } });
    expect(frameMessage({ type: 'navigate' })).toBeNull();
    expect(frameMessage('ready')).toBeNull();
    expect(frameMessage(['ready'])).toBeNull();
  });
});
