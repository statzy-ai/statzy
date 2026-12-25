import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { composeFor, guideFor, isNewer, parseFragment, release } from '../scripts/release.js';

/** Changelog entries kept one file per change in changes/, and gathered by the release script. */

const CHANGELOG = `# Changelog

Intro.

## Unreleased

### Security
- A hole closed.

### Fixes
- A bug fixed,
  over two lines.

## 0.2.1 — 2026-12-07

### Security
- Older.
`;

describe('a release', () => {
  it('reads a fragment: its section, whether it needs action on upgrade, and its text on one line', () => {
    expect(parseFragment('a.md', '---\nsection: Data\nupgrade: true\n---\nDatasets can be\nwritten by hand.\n')).toEqual({
      file: 'a.md',
      section: 'Data',
      upgrade: true,
      text: 'Datasets can be written by hand.',
    });
    // Several changes told as a list are an entry each.
    const list = parseFragment('l.md', '---\nsection: Fixes\nupgrade: false\n---\n- One thing,\n  and its end.\n- Another.\n');
    expect(release(CHANGELOG, '0.3.0', '2026-12-10', [list])).toContain('\n- One thing, and its end.\n- Another.\n');
    expect(() => parseFragment('b.md', 'No front matter')).toThrow(/front matter/);
    expect(() => parseFragment('c.md', '---\nupgrade: false\n---\nText')).toThrow(/section/);
    expect(() => parseFragment('d.md', '---\nsection: Data\n---\n  \n')).toThrow(/says nothing/);
    expect(() => parseFragment('e.md', '---\nsection: Dashbords\n---\nText')).toThrow(/"Dashbords" is not/);
  });

  it('makes the version’s section from Unreleased and the fragments, what to do on upgrade first, and empties Unreleased', () => {
    const out = release(CHANGELOG, '0.3.0', '2026-12-10', [
      { file: 'x.md', section: 'Fixes', upgrade: false, text: 'Another fix.' },
      { file: 'y.md', section: 'Install', upgrade: true, text: 'Set NEW_SETTING.' },
    ]);
    expect(out).toBe(`# Changelog

Intro.

## Unreleased

## 0.3.0 — 2026-12-10

### Upgrade notes
- Set NEW_SETTING.

### Security
- A hole closed.

### Fixes
- A bug fixed,
  over two lines.
- Another fix.

### Install
- Set NEW_SETTING.

## 0.2.1 — 2026-12-07

### Security
- Older.
`);
  });

  it('puts the new sections of fragments in the order of the list, after those written by hand', () => {
    const out = release(CHANGELOG, '0.3.0', '2026-12-10', [
      { file: 'a.md', section: 'Install', upgrade: false, text: 'Installed.' },
      { file: 'b.md', section: 'Data', upgrade: false, text: 'Data.' },
    ]);
    expect([...out.matchAll(/^### (.+)$/gm)].map((m) => m[1]).slice(0, 4)).toEqual(['Security', 'Fixes', 'Data', 'Install']);
  });

  it('only takes a version after the current one', () => {
    expect(isNewer('0.3.0', '0.2.9')).toBe(true);
    expect(isNewer('0.10.0', '0.9.0')).toBe(true);
    expect(isNewer('0.3.0', '0.3.0')).toBe(false);
    expect(isNewer('0.2.0', '0.3.0')).toBe(false);
  });

  it('refuses to make an empty release', () => {
    expect(() => release('# Changelog\n\n## Unreleased\n\n## 0.1.0 — 2026-01-01\n- x\n', '0.2.0', '2026-12-10', [])).toThrow(/Nothing to release/);
  });

  it('names the image compose starts, which is the version the code says it is', () => {
    const compose = readFileSync('deploy/compose.yaml', 'utf8');
    const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
    // The file as it is: the release before this one wrote it.
    expect(composeFor(compose, version)).toBe(compose);
    expect(composeFor(compose, '9.8.7')).toContain('    image: ghcr.io/statzy-ai/statzy:${STATZY_VERSION:-9.8.7}\n');
    expect(() => composeFor('image: statzy:local', '9.8.7')).toThrow(/does not name the published image/);
  });

  it('the install guide checks the image of this version, and the next one gets its own', () => {
    const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
    const guide = readFileSync('docs/install.md', 'utf8');
    expect(guideFor(guide, version)).toBe(guide);
    const next = guideFor(guide, '9.8.7');
    expect(next).toContain('cosign verify ghcr.io/statzy-ai/statzy:9.8.7 ');
    expect(next).toContain('release.yml@refs/tags/v9.8.7 ');
    // What happened in a version stays said of it.
    expect(next).toContain('Images are signed from version 0.4.0.');
    expect(() => guideFor('Nothing here.', '9.8.7')).toThrow(/how to check the published image/);
  });
});
