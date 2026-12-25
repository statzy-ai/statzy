/**
 * Cuts a release: `pnpm run release 0.3.0`.
 *
 * The changelog's Unreleased section and the entries waiting in changes/ become
 * the section of the new version, with what people upgrading must do first
 * (Upgrade notes). The fragments are deleted, package.json, the README's
 * status line, the image deploy/compose.yaml starts and the install guide's
 * commands to check it get the version, and the commands to publish it are
 * printed. Texts not translated yet stop it
 * (scripts/texts.ts). Nothing is committed, tagged or pushed: that is for
 * whoever runs it.
 */
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { missingTexts, report } from './texts.js';

export const SECTIONS = ['Upgrade notes', 'Security', 'Assistant', 'Dashboards', 'Components', 'Data', 'Sharing', 'Administration', 'Plugins', 'Install', 'Fixes'];

export interface Fragment {
  file: string;
  section: string;
  upgrade: boolean;
  text: string;
}

/** A fragment file: front matter (section, upgrade) and its text. */
export function parseFragment(file: string, source: string): Fragment {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(source);
  if (!m) throw new Error(`${file}: it needs a front matter between --- lines (section, upgrade).`);
  const fields = Object.fromEntries(
    m[1]!
      .split(/\r?\n/)
      .map((line) => /^(\w+):\s*(.*)$/.exec(line.trim()))
      .filter((x): x is RegExpExecArray => x !== null)
      .map((x) => [x[1]!, x[2]!.trim()]),
  );
  const section = fields['section'] ?? '';
  if (!SECTIONS.includes(section) || section === 'Upgrade notes') throw new Error(`${file}: "section" must be one of ${SECTIONS.slice(1).join(', ')}; "${section}" is not.`);
  const body = m[2]!.trim();
  // On one line. Several changes told as a list are an entry each.
  const line = (s: string) => s.trim().replace(/\s*\n\s*/g, ' ');
  const text = body.startsWith('- ') ? body.slice(2).split(/\r?\n- /).map(line).join('\n- ') : line(body);
  if (!text) throw new Error(`${file}: it says nothing.`);
  return { file, section, upgrade: fields['upgrade'] === 'true', text };
}

/** The Unreleased section as subsections in order: [title, entries]. */
function sectionsOf(unreleased: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let current = 'Changes';
  for (const line of unreleased.split('\n')) {
    const head = /^### (.+)$/.exec(line);
    if (head) {
      current = head[1]!.trim();
      if (!out.has(current)) out.set(current, []);
    } else if (line.startsWith('- ')) {
      if (!out.has(current)) out.set(current, []);
      out.get(current)!.push(line);
    } else if (line.trim() && out.get(current)?.length) {
      // A line that continues the entry above it.
      const list = out.get(current)!;
      list[list.length - 1] += `\n${line}`;
    }
  }
  return out;
}

/** The changelog with the release's section in place of Unreleased, which starts empty again. */
export function release(changelog: string, version: string, date: string, fragments: Fragment[]): string {
  const start = changelog.indexOf('\n## Unreleased');
  if (start < 0) throw new Error('CHANGELOG.md has no "## Unreleased" section.');
  const bodyStart = changelog.indexOf('\n', start + 1) + 1;
  const next = changelog.indexOf('\n## ', bodyStart);
  const end = next < 0 ? changelog.length : next + 1;
  const sections = sectionsOf(changelog.slice(bodyStart, end));
  // Sections written by hand keep their order; the fragments' new sections go after them, in the order of SECTIONS.
  const bySection = [...fragments].sort((a, b) => SECTIONS.indexOf(a.section) - SECTIONS.indexOf(b.section));
  for (const f of bySection) sections.set(f.section, [...(sections.get(f.section) ?? []), `- ${f.text}`]);
  // What people upgrading must do comes first, also repeated under its own section.
  const upgrade = [...fragments.filter((f) => f.upgrade).map((f) => `- ${f.text}`), ...(sections.get('Upgrade notes') ?? [])];
  sections.delete('Upgrade notes');
  const ordered = [...(upgrade.length ? [['Upgrade notes', upgrade] as const] : []), ...sections].filter(([, entries]) => entries.length);
  if (!ordered.length) throw new Error('Nothing to release: the Unreleased section and changes/ are empty.');
  const body = ordered.map(([title, entries]) => `### ${title}\n${entries.join('\n')}\n`).join('\n');
  return `${changelog.slice(0, start)}\n## Unreleased\n\n## ${version} — ${date}\n\n${body}\n${changelog.slice(end)}`;
}

/** Whether version a (x.y.z) comes after version b. */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (x![i] !== y![i]) return (x![i] ?? 0) > (y![i] ?? 0);
  return false;
}

/** The compose file with the image of a version as the one it starts. */
export function composeFor(compose: string, version: string): string {
  const image = /(image: ghcr\.io\/statzy-ai\/statzy:\$\{STATZY_VERSION:-)[^}]+(\})/;
  if (!image.test(compose)) throw new Error('deploy/compose.yaml does not name the published image (ghcr.io/statzy-ai/statzy:${STATZY_VERSION:-…}).');
  return compose.replace(image, `$1${version}$2`);
}

/** The install guide with the commands that check an image written for a version: copied as they are, they check the one people get. */
export function guideFor(guide: string, version: string): string {
  const named = /(ghcr\.io\/statzy-ai\/statzy:|release\.yml@refs\/tags\/v)\d+\.\d+\.\d+/g;
  if (!named.test(guide)) throw new Error('docs/install.md does not say how to check the published image (ghcr.io/statzy-ai/statzy:…).');
  return guide.replace(named, `$1${version}`);
}

async function main() {
  const version = process.argv[2] ?? '';
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    console.error('Usage: pnpm run release <version>, such as 0.3.0');
    process.exit(1);
  }
  const root = resolve(import.meta.dirname, '..');
  const current = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }).version;
  if (!isNewer(version, current)) {
    console.error(`The version must come after the current one, ${current}.`);
    process.exit(1);
  }
  const missing = await missingTexts();
  if (missing.length) {
    console.error(`These texts are not translated yet:\n\n${report(missing)}`);
    process.exit(1);
  }
  const dir = join(root, 'changes');
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'README.md').sort() : [];
  const fragments = files.map((f) => parseFragment(f, readFileSync(join(dir, f), 'utf8')));
  // The day where it is cut, not in UTC (sv-SE writes dates as YYYY-MM-DD).
  const date = new Date().toLocaleDateString('sv-SE');
  const changelogPath = join(root, 'CHANGELOG.md');
  writeFileSync(changelogPath, release(readFileSync(changelogPath, 'utf8'), version, date, fragments));
  for (const f of files) unlinkSync(join(dir, f));
  const pkgPath = join(root, 'package.json');
  const pkg = readFileSync(pkgPath, 'utf8');
  writeFileSync(pkgPath, pkg.replace(/"version": "[^"]+"/, `"version": "${version}"`));
  const readmePath = join(root, 'README.md');
  writeFileSync(readmePath, readFileSync(readmePath, 'utf8').replace(/^Version \d+\.\d+\.\d+,/m, `Version ${version},`));
  const composePath = join(root, 'deploy', 'compose.yaml');
  writeFileSync(composePath, composeFor(readFileSync(composePath, 'utf8'), version));
  const guidePath = join(root, 'docs', 'install.md');
  writeFileSync(guidePath, guideFor(readFileSync(guidePath, 'utf8'), version));
  console.log(`Released ${version} in CHANGELOG.md (${fragments.length} entries from changes/), package.json, README.md, deploy/compose.yaml and docs/install.md.`);
  console.log(`Review the diff, commit it on master, then publish it (.github/workflows/release.yml builds and signs the image once CI passes):`);
  console.log(`  git tag -a v${version} -m "Statzy ${version}" && git push origin master v${version}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main();
