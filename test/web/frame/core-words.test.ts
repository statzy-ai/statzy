import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MESSAGES as CORE } from '../../../web/core/messages';
import { MESSAGES as FRAME } from '../../../web/frame/messages';

/**
 * The core components' words live with them (web/core/messages.ts), the
 * frame's own and those every plugin may use stay in the frame: each word
 * core asks for is in one of the two, and none is in both.
 */

const ROOT = join(import.meta.dirname, '../../../web/core');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(join(dir, e.name)) : e.name.endsWith('.ts') && e.name !== 'messages.ts' ? [readFileSync(join(dir, e.name), 'utf8')] : [],
  );
}

const code = sources(ROOT).join('\n');
const coreKeys = Object.keys(CORE.en);
const frameKeys = new Set(Object.keys(FRAME.en));

describe('core words', () => {
  it('are core’s alone: none of them hides one of the frame’s', () => {
    expect(coreKeys.filter((k) => frameKeys.has(k))).toEqual([]);
  });

  it('are each asked for by a core component (a status light’s word by its state)', () => {
    const unused = coreKeys.filter((k) => !code.includes(`'${k}'`) && !k.startsWith('light.'));
    expect(unused).toEqual([]);
  });

  it('cover every word core asks for, with the frame’s', () => {
    // A key put together (a status light's 'light.' + its state) is checked by its words above.
    const asked = [...code.matchAll(/(?:ctx\.t\(\s*|fail\(ctx,\s*)'([^']+)'(?!\s*\+)/g)].map((m) => m[1]!);
    expect(asked.length).toBeGreaterThan(100);
    expect([...new Set(asked)].filter((k) => !Object.hasOwn(CORE.en, k) && !frameKeys.has(k))).toEqual([]);
  });
});
