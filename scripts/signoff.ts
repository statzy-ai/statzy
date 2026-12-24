/**
 * Says which commits of a pull request lack the line that certifies where they
 * come from (the Developer Certificate of Origin, in DCO):
 *
 *   node scripts/signoff.ts origin/master HEAD
 *
 * CI runs it on every pull request a person sends. It needs nothing installed.
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

export interface Commit {
  sha: string;
  /** The author's address: the one the line must carry. */
  email: string;
  subject: string;
  /** What its Signed-off-by lines say: a name and an address each. */
  signedBy: string[];
}

/** The commits that are in head and not in base, without merges: those bring nothing of their own. */
export function commitsBetween(base: string, head: string, cwd = process.cwd()): Commit[] {
  const format = '%H%x1f%ae%x1f%s%x1f%(trailers:key=Signed-off-by,valueonly,unfold,separator=%x1e)';
  const out = execFileSync('git', ['log', '-z', '--no-merges', '--reverse', `--format=${format}`, `${base}..${head}`, '--'], { cwd, encoding: 'utf8' });
  return out
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [sha = '', email = '', subject = '', signed = ''] = line.split('\x1f');
      return { sha, email, subject, signedBy: signed.split('\x1e').map((s) => s.trim()).filter(Boolean) };
    });
}

/** Those whose author did not sign them off: someone else's line does not speak for them. */
export function unsigned(commits: Commit[]): Commit[] {
  return commits.filter((c) => !c.signedBy.some((line) => /<([^<>]+)>$/.exec(line)?.[1]?.toLowerCase() === c.email.toLowerCase()));
}

function main() {
  const [base, head = 'HEAD'] = process.argv.slice(2);
  if (!base) {
    console.error('Usage: node scripts/signoff.ts <base> [head], such as origin/master HEAD');
    process.exit(1);
  }
  const commits = commitsBetween(base, head);
  const missing = unsigned(commits);
  if (!missing.length) {
    console.log(`Every commit is signed off (${commits.length}).`);
    return;
  }
  console.error('These commits are not signed off by their author:\n');
  for (const c of missing) console.error(`  ${c.sha.slice(0, 8)} ${c.subject} (${c.email})`);
  console.error('\nA commit ends with "Signed-off-by: Your Name <its author\'s address>", which `git commit -s` writes.');
  console.error('For commits already made: git rebase --signoff origin/master, then git push --force-with-lease.');
  console.error('What it certifies: the DCO file. Why it is asked: CONTRIBUTING.md, "License of contributions".');
  process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main();
