import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commitsBetween, unsigned } from '../scripts/signoff.js';

/** The line that certifies where a contribution comes from (DCO), asked of every commit of a pull request. */

describe('the sign-off of a pull request', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'signoff-'));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Ana', '-c', 'user.email=ana@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=none', ...args], { cwd, encoding: 'utf8', timeout: 10_000 }).trim();
  const commit = (message: string, ...more: string[]) => git('commit', '-q', '--allow-empty', '-m', message, ...more);

  it('names the commits whose author did not sign them, and no other', () => {
    git('init', '-q', '-b', 'master');
    commit('Before the pull request, unsigned');
    git('checkout', '-q', '-b', 'change');
    commit('Signed as git writes it', '-s');
    commit('Signed in capitals, beside another line\n\nWhat it does.\n\nCo-Authored-By: Luis <luis@example.com>\nSigned-off-by: Ana <Ana@Example.com>');
    commit('Not signed');
    commit('Signed by someone else\n\nSigned-off-by: Luis <luis@example.com>');
    // Said in the middle of the message, it is not the line git reads.
    commit('Only talks about it\n\nSigned-off-by: Ana <ana@example.com>\n\nThat line goes at the end.');
    // A merge brings nothing of its own.
    git('checkout', '-q', 'master');
    commit('Meanwhile, on master');
    git('checkout', '-q', 'change');
    git('merge', '-q', '--no-ff', '-m', 'Merge master', 'master');

    const commits = commitsBetween('master', 'change', cwd);
    expect(commits.map((c) => c.subject)).toEqual(['Signed as git writes it', 'Signed in capitals, beside another line', 'Not signed', 'Signed by someone else', 'Only talks about it']);
    expect(unsigned(commits).map((c) => c.subject)).toEqual(['Not signed', 'Signed by someone else', 'Only talks about it']);
    expect(commitsBetween('change', 'change', cwd)).toEqual([]);
  });
});
