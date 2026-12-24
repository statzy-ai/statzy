import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** What the documentation points to is there: the pages it links, their headings, and the files it names. */

/** Without its code blocks, whose text is not the page's. */
const prose = (file: string) => readFileSync(resolve(file), 'utf8').replace(/^```[\s\S]*?^```/gm, '');

const PAGES = ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', ...new Set([...prose('README.md').matchAll(/\((docs\/[\w-]+\.md)[)#]/g)].map((m) => m[1]!))];

/** The anchors of a page's headings, as GitHub makes them. */
const anchors = (file: string) =>
  new Set(
    [...prose(file).matchAll(/^#{1,6} +(.+)$/gm)].map(([, title]) =>
      title!
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/`/g, '')
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N} _-]/gu, '')
        .replace(/ /g, '-'),
    ),
  );

describe('the documentation', () => {
  it('links pages and headings that exist', () => {
    const broken: string[] = [];
    for (const page of PAGES) {
      for (const [, target] of prose(page).matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^[a-z][a-z0-9+.-]*:/i.test(target!)) continue;
        const [path, anchor] = target!.split('#') as [string, string?];
        const file = path ? join(dirname(page), path) : page;
        if (!existsSync(resolve(file))) broken.push(`${page}: ${target}`);
        else if (anchor && file.endsWith('.md') && !anchors(file).has(anchor)) broken.push(`${page}: ${target}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it('is all reachable from the README', () => {
    const kept = execFileSync('git', ['ls-files', 'docs/*.md'], { encoding: 'utf8' }).split('\n').filter((f) => /^docs\/[^/]+\.md$/.test(f));
    expect(kept.length).toBeGreaterThan(15);
    expect(kept.filter((page) => !PAGES.includes(page))).toEqual([]);
  });

  it('names files that exist, where it says how the platform is built', () => {
    const missing: string[] = [];
    for (const page of ['docs/architecture.md', 'docs/in-house.md']) {
      for (const [, name] of prose(page).matchAll(/`((?:src|web|test|e2e|plugins|gallery|scripts)\/[\w./-]+)`/g)) {
        if (!existsSync(resolve(name!))) missing.push(`${page}: ${name}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('says of each part written here what it follows or leaves out, what holds it to it, and when to change it', () => {
    const parts = prose('docs/in-house.md').split(/^### /m).slice(1);
    expect(parts.length).toBeGreaterThan(15);
    for (const part of parts) {
      const title = part.split('\n')[0]!;
      for (const said of ['**Leaves out**', '**Held to it by**', '**Change it when**']) expect(part, title).toContain(said);
      // The tests it names are tests.
      expect(part, title).toMatch(/`test\/[\w./-]+\.tsx?`/);
    }
  });
});
