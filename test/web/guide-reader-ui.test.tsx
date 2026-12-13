import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { GuideFile, GuideSearch, TeamGuide } from '../../web/src/api';
import { t } from '../../web/src/i18n';
import { navigate, useLocation } from '../../web/src/router';
import { GuideReader } from '../../web/src/pages/GuideReader';
import { Fail, fakeServer } from './fake-server';

/**
 * The guide reader as a lead uses it: the guide opens on its instructions,
 * the tree works with the keyboard, words naming a file open it, a search
 * goes to the line it found, and deleting a file opens the next one.
 */

const BASE = '/api/admin/teams/acme/sales/guides/sales-guide';
const START = '/admin/t/acme/sales?tab=guides&guide=sales-guide';

const guide: TeamGuide = {
  name: 'sales-guide',
  description: 'Use when someone asks about orders',
  body: '# Sales guide\n\nStart with `references/rules.md`. Column notes are in `model/columns/`.\n\n## Queries\n\nSee [the orders query](sql/orders.sql).\n\n## Checks\n\nRun the checks.',
  updated_at: '2026-12-01T10:00:00Z',
  updated_by: 'Ana',
};

const entry = (path: string, over: Partial<GuideFile> = {}): GuideFile => ({
  path,
  size: 100,
  title: '',
  updated_at: '2026-12-01T10:00:00Z',
  updated_by: 'Ana',
  reads: 'whole',
  mentioned: true,
  ...over,
});

const RULES = '# Rules\n\n## Refunds\n\nA refund within 30 days cancels the order.\n\n## Valid sale\n\nPaid orders count.\n\nOlder rules were in `references/gone.md`; the state is in `orders.status`.\n\nThe [refund policy](https://example.com/policy) is public, [a script](javascript:alert) is only words, and [back to refunds](#refunds) stays in the file.';
const BODIES: Record<string, string> = {
  'references/rules.md': RULES,
  'references/old.md': '# Old notes',
  'sql/orders.sql': '-- Orders\nSELECT 1\nFROM orders\nWHERE refunded_at IS NULL',
  ...Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`model/columns/c${i + 1}.md`, `# c${i + 1}`])),
};

function Harness() {
  // As the team's administration does: the file, and the filter the list of guides asks for, come from the address.
  const { query } = useLocation();
  return (
    <GuideReader
      team="acme/sales"
      name="sales-guide"
      file={query.get('file')}
      section={query.get('section')}
      unmentioned={query.get('show') === 'unmentioned'}
      summary={undefined}
      reload={async () => {}}
    />
  );
}

function setup(start = START, description = guide.description) {
  let files = Object.keys(BODIES).map((path) =>
    entry(path, {
      size: BODIES[path]!.length,
      mentioned: path !== 'references/old.md',
      reads: path === 'references/rules.md' ? 'outline' : 'whole',
    }),
  );
  // Files deleted from the guide, which its next import leaves out.
  let removed: string[] = [];
  const routes: Record<string, Parameters<typeof fakeServer>[0][string]> = {
    [`GET ${BASE}`]: () => ({ ...guide, description }),
    [`GET ${BASE}/files`]: () => ({ files, removed }),
    [`DELETE ${BASE}/removed`]: () => {
      const allowed = removed.length;
      removed = [];
      return { allowed };
    },
    [`GET ${BASE}/search`]: (r): GuideSearch => ({
      query: r.query.get('q') ?? '',
      total: 1,
      words: ['refund'],
      matches: [{ guide: 'sales-guide', file: 'references/rules.md', line: 5, heading: 'Refunds', text: 'A refund within 30 days cancels the order.' }],
    }),
  };
  for (const path of Object.keys(BODIES)) {
    routes[`GET ${BASE}/files/${path}`] = () => ({ ...entry(path), size: BODIES[path]!.length, body: BODIES[path] });
    routes[`DELETE ${BASE}/files/${path}`] = () => {
      files = files.filter((f) => f.path !== path);
      removed = [...removed, path];
      return { ok: true };
    };
  }
  const server = fakeServer(routes);
  history.replaceState(null, '', start);
  render(<Harness />);
  return server;
}

beforeEach(() => {
  // Nothing is laid out in jsdom: scrolling is only recorded.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const tree = () => screen.getByRole('tree', { name: t('team.guides.reader.filesLabel') });
const item = (name: string | RegExp) => within(tree()).getByRole('treeitem', { name });

describe('the guide reader', () => {
  it('opens on the instructions, under the guide’s description and figures, with the tree beside them', async () => {
    setup();
    await screen.findByText('Use when someone asks about orders');
    expect(screen.getByRole('heading', { name: /Sales guide/, level: 2 })).toBeTruthy();
    expect(item(/^SKILL\.md/).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText(/the assistant reads it whole each time it uses the guide/)).toBeTruthy();
    // A folder of many files starts collapsed; the others open.
    expect(item(/^columns/).getAttribute('aria-expanded')).toBe('false');
    expect(item(/^references/).getAttribute('aria-expanded')).toBe('true');
    // A file nothing mentions says so.
    expect(item(/^old\.md/).textContent).toContain(t('team.guides.reader.notMentioned'));
    // Three headings: an outline.
    expect(screen.getAllByRole('link', { name: 'Queries' }).length).toBeGreaterThan(0);
  });

  it('moves through the tree with the keyboard and opens a file with Enter', async () => {
    setup();
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('treeitem', { name: /^columns/ }));
    expect(item(/^columns/).getAttribute('aria-expanded')).toBe('true');
    await user.keyboard('{ArrowLeft}');
    expect(item(/^columns/).getAttribute('aria-expanded')).toBe('false');
    await user.keyboard('{ArrowRight}');
    expect(item(/^columns/).getAttribute('aria-expanded')).toBe('true');
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(item(/^c1\.md/));
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(item(/^columns/));
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(document.activeElement).toBe(item(/^SKILL\.md/));
    await user.keyboard('{End}{Enter}');
    await waitFor(() => expect(location.search).toContain('file=sql/orders.sql'));
    expect(await screen.findByText('FROM orders')).toBeTruthy();
    expect(item(/^orders\.sql/).getAttribute('aria-selected')).toBe('true');
  });

  it('leaves the folders as they were while a filter opens them all, whatever is clicked meanwhile', async () => {
    setup();
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('treeitem', { name: /^columns/ }));
    expect(item(/^columns/).getAttribute('aria-expanded')).toBe('true');
    const filter = screen.getByRole('searchbox', { name: t('team.guides.reader.filter') });
    await user.type(filter, 'c1');
    // Open because of the filter: a click on it changes nothing hidden behind it.
    await user.click(item(/^columns/));
    expect(item(/^columns/).getAttribute('aria-expanded')).toBe('true');
    await user.clear(filter);
    expect(item(/^columns/).getAttribute('aria-expanded')).toBe('true');
  });

  it('opens a file named in the text, shows a folder named in it, and says how the assistant reads each file', async () => {
    setup();
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('link', { name: 'references/rules.md' }));
    await screen.findByText('A refund within 30 days cancels the order.');
    expect(location.search).toContain('file=references/rules.md');
    expect(screen.getByText(/the assistant reads its outline, then one section/)).toBeTruthy();
    // The path is in the document's bar; its folder shows the folder in the tree.
    const crumb = screen.getByRole('navigation', { name: t('team.guides.reader.path') });
    expect(crumb.textContent).toContain('rules.md');

    await user.click(item(/^SKILL\.md/));
    await user.click(await screen.findByRole('button', { name: 'model/columns/' }));
    await waitFor(() => expect(item(/^columns/).getAttribute('aria-expanded')).toBe('true'));
    expect(document.activeElement).toBe(item(/^columns/));
  });

  it('scrolls the tree to a file opened inside a closed folder once its row appears', async () => {
    setup();
    await screen.findByText('Use when someone asks about orders');
    expect(item(/^columns/).getAttribute('aria-expanded')).toBe('false');
    // The tree's box shows 100 pixels; the rows of the closed folder come far below.
    const box = document.querySelector<HTMLElement>('.guide-tree-box')!;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this === box) return DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 100 });
      return DOMRect.fromRect({ x: 0, y: this.getAttribute('title') === 'model/columns/c14.md' ? 900 : 0, width: 200, height: 20 });
    });
    box.scrollTop = 0;
    act(() => navigate(`${START}&file=model/columns/c14.md`));
    await waitFor(() => expect(item(/^c14\.md/).getAttribute('aria-selected')).toBe('true'));
    expect(box.scrollTop).toBe(900 + 20 - 100 + 8);
  });

  it('searches inside the files and goes to the line found, marking it', async () => {
    const server = setup();
    const user = userEvent.setup({ delay: null });
    await screen.findByText('Use when someone asks about orders');
    await user.click(screen.getByRole('button', { name: t('team.guides.reader.modeContents') }));
    await user.type(screen.getByRole('searchbox'), 'refund');
    const hit = await screen.findByRole('button', { name: /A refund within 30 days/ });
    expect(server.to(`GET ${BASE}/search`).at(-1)!.query.get('q')).toBe('refund');
    expect(within(hit).getByText('refund').tagName).toBe('MARK');
    await user.click(hit);
    await waitFor(() => expect(document.querySelector('.md [data-line="5"]')?.classList.contains('is-flash')).toBe(true));
    expect(document.querySelector('.md [data-line="5"]')!.textContent).toBe('A refund within 30 days cancels the order.');
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it('opens a file at the section the address names, and puts a section in the address to share it', async () => {
    setup(`${START}&file=references/rules.md&section=valid-sale`);
    await screen.findByText('Paid orders count.');
    await waitFor(() => expect(document.getElementById('gh-valid-sale')?.classList.contains('is-flash')).toBe(true));
    expect(document.getElementById('gh-refunds')!.classList.contains('is-flash')).toBe(false);
    // The sign beside a heading is a link to the file at that section: it can open in a new tab.
    const user = userEvent.setup({ delay: null });
    const anchor = screen.getByRole('link', { name: t('team.guides.reader.anchor', { section: 'Refunds' }) });
    expect(anchor.getAttribute('href')).toBe(`${START}&file=references/rules.md&section=refunds`);
    await user.click(anchor);
    await waitFor(() => expect(location.search).toContain('section=refunds'));
    expect(location.search).toContain('file=references/rules.md');
  });

  it('marks a file named as code that the guide does not have, and leaves other code alone', async () => {
    setup(`${START}&file=references/rules.md`);
    const gone = await screen.findByText('references/gone.md');
    expect(gone.closest('.md-link-missing')?.getAttribute('title')).toBe(t('team.guides.reader.missing', { path: 'references/gone.md' }));
    expect(screen.getByText('orders.status').closest('.md-link-missing')).toBeNull();
  });

  it('on a narrow screen keeps the focus inside the files panel while it covers the document', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(width < 900px)', media: query, addEventListener() {}, removeEventListener() {} }));
    setup();
    const user = userEvent.setup({ delay: null });
    await screen.findByText('Use when someone asks about orders');
    expect(screen.queryByRole('dialog')).toBeNull();
    const button = screen.getByRole('button', { name: t('team.guides.reader.files') });
    await user.click(button);
    const panel = screen.getByRole('dialog', { name: t('team.guides.reader.filesLabel') });
    expect(panel.getAttribute('aria-modal')).toBe('true');
    // Opening it puts the focus in its search box.
    await waitFor(() => expect(document.activeElement).toBe(within(panel).getByRole('searchbox')));
    // Tab past the last control of the panel comes back to its first; Shift+Tab from the first goes to the last.
    const first = within(panel).getByRole('button', { name: t('team.guides.reader.modeNames') });
    first.focus();
    await user.tab({ shift: true });
    expect(panel.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(first);
    await user.tab();
    expect(document.activeElement).toBe(first);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('says each state of a search in one live region that is there before the search starts', async () => {
    setup();
    const user = userEvent.setup({ delay: null });
    await screen.findByText('Use when someone asks about orders');
    await user.click(screen.getByRole('button', { name: t('team.guides.reader.modeContents') }));
    const side = screen.getByRole('complementary', { name: t('team.guides.reader.filesLabel') });
    const status = within(side).getByRole('status');
    expect(status.textContent).toBe(t('team.guides.reader.searchShort'));
    await user.type(screen.getByRole('searchbox'), 'refund');
    await screen.findByRole('button', { name: /A refund within 30 days/ });
    expect(within(side).getByRole('status')).toBe(status);
    expect(status.textContent).toMatch(/1 line/);
  });

  it('searches for words the server reads as words, such as 1.5 or c#, and waits for two characters', async () => {
    const server = setup();
    const user = userEvent.setup({ delay: null });
    await screen.findByText('Use when someone asks about orders');
    await user.click(screen.getByRole('button', { name: t('team.guides.reader.modeContents') }));
    await user.type(screen.getByRole('searchbox'), 'c');
    expect(await screen.findByText(t('team.guides.reader.searchShort'))).toBeTruthy();
    await user.type(screen.getByRole('searchbox'), '#');
    await waitFor(() => expect(server.to(`GET ${BASE}/search`).at(-1)?.query.get('q')).toBe('c#'));
    await user.clear(screen.getByRole('searchbox'));
    await user.type(screen.getByRole('searchbox'), '1.5');
    await waitFor(() => expect(server.to(`GET ${BASE}/search`).at(-1)?.query.get('q')).toBe('1.5'));
  });

  it('filters the files nothing mentions, and deleting one opens the next file', async () => {
    const server = setup();
    const user = userEvent.setup({ delay: null });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await user.click(await screen.findByRole('button', { name: new RegExp(t('team.guides.reader.unmentioned')) }));
    expect(within(tree()).getAllByRole('treeitem').map((li) => li.textContent?.split(/\d/)[0])).toEqual(['references', 'old.md']);
    await user.click(item(/^old\.md/));
    await screen.findByRole('heading', { name: /Old notes/ });
    await act(async () => {
      await user.click(screen.getByRole('button', { name: t('team.guides.file.delete') }));
    });
    await waitFor(() => expect(server.to(`DELETE ${BASE}/files/references/old.md`)).toHaveLength(1));
    await waitFor(() => expect(location.search).toContain('file=references/rules.md'));
    await screen.findByText('A refund within 30 days cancels the order.');
    expect(screen.queryByRole('button', { name: new RegExp(t('team.guides.reader.unmentioned')) })).toBeNull();
    // The last such file gone, the filter goes too: the whole tree shows again.
    expect(item(/^rules\.md/).getAttribute('aria-selected')).toBe('true');
    expect(item(/^SKILL\.md/)).toBeTruthy();
  });

  it('keeps the guide on screen when reading it again fails, with a way to read it again', async () => {
    const server = setup(`${START}&file=references/old.md`);
    const user = userEvent.setup({ delay: null });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await screen.findByRole('heading', { name: /Old notes/ });
    const list = server.routes[`GET ${BASE}/files`]!;
    server.routes[`GET ${BASE}/files`] = () => new Fail(503, 'The server is busy.');
    await act(async () => {
      await user.click(screen.getByRole('button', { name: t('team.guides.file.delete') }));
    });
    expect(await screen.findByText(/The server is busy\./)).toBeTruthy();
    // The guide stays: its tree and the document are still there.
    expect(tree()).toBeTruthy();
    expect(item(/^SKILL\.md/)).toBeTruthy();
    server.routes[`GET ${BASE}/files`] = list;
    await user.click(screen.getByRole('button', { name: t('common.retry') }));
    await waitFor(() => expect(screen.queryByText(/The server is busy\./)).toBeNull());
    expect(within(tree()).queryByRole('treeitem', { name: /^old\.md/ })).toBeNull();
  });

  it('renamed, goes to the new name without reading the old one again', async () => {
    const server = setup();
    const user = userEvent.setup({ delay: null });
    await screen.findByText('Use when someone asks about orders');
    server.routes[`PUT ${BASE}`] = () => ({ name: 'sales-handbook', status: 'updated' });
    await user.click(screen.getByRole('button', { name: t('team.guides.edit') }));
    const field = await screen.findByLabelText(t('team.guides.name'));
    await user.clear(field);
    await user.type(field, 'sales-handbook');
    const reads = server.to(`GET ${BASE}`).length;
    // The old name is gone: reading it now would fail.
    server.routes[`GET ${BASE}`] = () => new Fail(404, 'There is no guide sales-guide.');
    await user.click(screen.getByRole('button', { name: t('common.save') }));
    await waitFor(() => expect(location.search).toContain('guide=sales-handbook'));
    expect(server.to(`GET ${BASE}`)).toHaveLength(reads);
  });

  it('says which deleted files a new import leaves out, and lets them come back', async () => {
    const server = setup(`${START}&file=references/old.md`);
    const user = userEvent.setup({ delay: null });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await screen.findByRole('heading', { name: /Old notes/ });
    await act(async () => {
      await user.click(screen.getByRole('button', { name: t('team.guides.file.delete') }));
    });
    await waitFor(() => expect(server.to(`DELETE ${BASE}/files/references/old.md`)).toHaveLength(1));
    await user.click(item(/^SKILL\.md/));
    const note = await screen.findByText(t('team.guides.removed', { files: 'references/old.md' }));
    await user.click(within(note.closest('.guide-removed')! as HTMLElement).getByRole('button', { name: t('team.guides.removedAllow') }));
    await screen.findByText(t('team.guides.removedAllowed'));
    expect(server.to(`DELETE ${BASE}/removed`)).toHaveLength(1);
    expect(screen.queryByText(t('team.guides.removed', { files: 'references/old.md' }))).toBeNull();
  });

  it('opens with only the files nothing mentions when the list of guides asks for them', async () => {
    setup(`${START}&show=unmentioned`);
    const chip = await screen.findByRole('button', { name: new RegExp(t('team.guides.reader.unmentioned')) });
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(within(tree()).getAllByRole('treeitem').map((li) => li.textContent?.split(/\d/)[0])).toEqual(['references', 'old.md']);
    // The document is still the instructions; the filter goes off like any other.
    expect(screen.getByRole('heading', { name: /Sales guide/, level: 2 })).toBeTruthy();
    await userEvent.setup({ delay: null }).click(chip);
    expect(item(/^SKILL\.md/)).toBeTruthy();
  });

  it('shows the first lines of a long description and all of it on demand, without leaving the guide', async () => {
    // Nothing is laid out in jsdom: a clamped description is taller than its box, an open one is not.
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('is-clamped') ? 260 : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('is-clamped') ? 102 : 0;
    });
    const long = `Use when someone asks about orders. ${'It covers refunds, channels and regions. '.repeat(25)}`.trim();
    setup(START, long);
    const text = await screen.findByText(long);
    expect(text.classList.contains('is-clamped')).toBe(true);
    // The button comes once the description has been measured, a render after the text.
    const more = await screen.findByRole('button', { name: t('team.guides.reader.showAll') });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    await userEvent.setup({ delay: null }).click(more);
    expect(text.classList.contains('is-clamped')).toBe(false);
    expect(screen.getByRole('button', { name: t('team.guides.reader.showLess') }).getAttribute('aria-expanded')).toBe('true');
    expect(location.search).toBe('?tab=guides&guide=sales-guide');
  });

  it('marks in the outline the section scrolled to', async () => {
    setup(`${START}&file=references/rules.md`);
    await screen.findByText('Paid orders count.');
    // Nothing is laid out in jsdom: each heading says where it is, and the page scrolls.
    const tops: Record<string, number> = { 'gh-rules': -400, 'gh-refunds': 60, 'gh-valid-sale': 700 };
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return DOMRect.fromRect({ x: 0, y: tops[this.id] ?? 0, width: 200, height: 20 });
    });
    const outline = within(screen.getByRole('navigation', { name: t('team.guides.reader.onThisPage') }));
    const marked = () => outline.getAllByRole('link').filter((a) => a.getAttribute('aria-current') === 'location').map((a) => a.textContent);
    act(() => void window.dispatchEvent(new Event('scroll')));
    await waitFor(() => expect(marked()).toEqual(['Refunds']));
    tops['gh-refunds'] = -200;
    tops['gh-valid-sale'] = 90;
    act(() => void window.dispatchEvent(new Event('scroll')));
    await waitFor(() => expect(marked()).toEqual(['Valid sale']));
  });

  it('copies the path of the file open, and downloads the file or the guide as it is', async () => {
    const made: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      made.push(b as Blob);
      return 'blob:guide';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const saved: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.push(this.download);
    });
    setup(`${START}&file=sql/orders.sql`);
    // user-event stands in for the clipboard, which browsers give only to secure pages.
    vi.stubGlobal('isSecureContext', true);
    const user = userEvent.setup({ delay: null });
    await screen.findByText('FROM orders');
    await user.click(screen.getByRole('button', { name: t('team.guides.reader.copyPath') }));
    expect(await navigator.clipboard.readText()).toBe('sql/orders.sql');
    expect(await screen.findByRole('button', { name: t('team.guides.reader.copied') })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: t('team.guides.file.download') }));
    expect(saved).toEqual(['orders.sql']);
    expect(await made[0]!.text()).toBe(BODIES['sql/orders.sql']);

    // The instructions download as the guide's SKILL.md, with its name and description.
    await user.click(item(/^SKILL\.md/));
    await screen.findByText('Run the checks.');
    await user.click(screen.getByRole('button', { name: t('team.guides.file.download') }));
    expect(saved.at(-1)).toBe('sales-guide.SKILL.md');
    const skill = await made.at(-1)!.text();
    expect(skill).toContain('name: sales-guide');
    expect(skill).toContain('description: "Use when someone asks about orders"');
    expect(skill).toContain('Run the checks.');
  });

  it('opens a web link in a new tab, leaves an unsafe one as words, and goes to a section of the same file', async () => {
    const server = setup(`${START}&file=references/rules.md`);
    const web = await screen.findByRole('link', { name: 'refund policy' });
    expect(web.getAttribute('href')).toBe('https://example.com/policy');
    expect(web.getAttribute('target')).toBe('_blank');
    expect(web.getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.queryByRole('link', { name: 'a script' })).toBeNull();
    expect(web.closest('p')!.textContent).toContain('a script is only words');

    const back = screen.getByRole('link', { name: 'back to refunds' });
    expect(back.getAttribute('href')).toBe(`${START}&file=references/rules.md&section=refunds`);
    await userEvent.setup({ delay: null }).click(back);
    await waitFor(() => expect(location.search).toContain('section=refunds'));
    expect(location.search).toContain('file=references/rules.md');
    // The same file: it is not read again.
    expect(server.to(`GET ${BASE}/files/references/rules.md`)).toHaveLength(1);
  });

  it('shows a short description whole, with nothing to open', async () => {
    setup();
    await screen.findByText('Use when someone asks about orders');
    expect(screen.queryByRole('button', { name: t('team.guides.reader.showAll') })).toBeNull();
  });
});
