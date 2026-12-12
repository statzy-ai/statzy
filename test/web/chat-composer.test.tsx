import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AiUsage, Mentionables } from '../../web/src/api';
import { setLanguage, t } from '../../web/src/i18n';
import { ChatPanel } from '../../web/src/pages/ChatPanel';
import { mentionOptions, mentionsIn, menuTrigger } from '../../web/src/pages/chat/composer';
import { eventStream, fakeServer } from './fake-server';

/** Naming the team's datasets, dashboards and guides with @ in the chat box (CHAT-12). */

afterEach(() => {
  setLanguage('en');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const known: Mentionables = {
  datasets: [
    { name: 'sales_raw', certified: false, description: 'Every order line, as the shop writes it.' },
    { name: 'sales_by_day', certified: true, description: 'Paid orders per day.' },
    { name: 'visits', certified: false, description: '' },
  ],
  dashboards: [{ name: 'sales', title: 'Sales overview' }],
  guides: [{ name: 'returns', description: 'How the team counts returns.' }],
};

describe('the @ menu', () => {
  it('opens on an @ at the start of a word, never inside an address', () => {
    expect(menuTrigger('What does @sal', 14)).toEqual({ char: '@', start: 10, query: 'sal' });
    expect(menuTrigger('@', 1)).toEqual({ char: '@', start: 0, query: '' });
    expect(menuTrigger('Write to ana@example.com', 24)).toBeNull();
    expect(menuTrigger('What does @sales mean', 21)).toBeNull();
    // Only what is before the caret counts.
    expect(menuTrigger('@sales and more', 3)).toEqual({ char: '@', start: 0, query: 'sa' });
  });

  it('offers what matches, names that start with it first and certified datasets before the rest', () => {
    const options = mentionOptions(known, 'sal');
    expect(options.map((o) => o.id)).toEqual(['dataset:sales_by_day', 'dataset:sales_raw', 'dashboard:sales']);
    expect(options[0]).toMatchObject({ group: t('chat.mention.datasets'), insert: '@sales_by_day ', mention: { kind: 'dataset', name: 'sales_by_day' } });
    expect(options[0]!.hint).toContain(t('chat.mention.certified'));
    // A dashboard is found by its title too, a guide by its name.
    expect(mentionOptions(known, 'overview').map((o) => o.id)).toEqual(['dashboard:sales']);
    expect(mentionOptions(known, 'ret').map((o) => o.id)).toEqual(['guide:returns']);
    // What they are about finds them too, after the names.
    expect(mentionOptions(known, 'paid').map((o) => o.id)).toEqual(['dataset:sales_by_day']);
    expect(mentionOptions(known, 'order').map((o) => o.id)).toEqual(['dataset:sales_by_day', 'dataset:sales_raw']);
    expect(mentionOptions(known, '')).toHaveLength(5);
  });

  it('sends what a message still names: what was picked, and known names typed in full', () => {
    const picked = [
      { kind: 'dashboard' as const, name: 'sales' },
      { kind: 'dataset' as const, name: 'sales_raw' },
    ];
    expect(mentionsIn('Is @sales right? Ask @returns about @nope', picked, known)).toEqual([
      { kind: 'dashboard', name: 'sales' },
      { kind: 'guide', name: 'returns' },
    ]);
    // Without the list read yet, only what was picked.
    expect(mentionsIn('@sales_raw and @returns', picked, null)).toEqual([{ kind: 'dataset', name: 'sales_raw' }]);
    const many = Array.from({ length: 8 }, (_, i) => ({ kind: 'dataset' as const, name: `d${i}` }));
    expect(mentionsIn(many.map((m) => `@${m.name}`).join(' '), many, null)).toHaveLength(5);
  });
});

describe('the chat box', () => {
  const usage: AiUsage = { enabled: true, used_usd: 1, limit_usd: 10, default_limit: true };

  it('picks with the keyboard, keeps the caret after the name, and sends what the message names', async () => {
    const server = fakeServer({
      'GET /api/chat': () => ({ conversations: [] }),
      'GET /api/chat/mentions': () => known,
      'POST /api/chat': () => ({ id: 'c1' }),
      'POST /api/chat/c1/messages': () => eventStream([{ type: 'turn', turn: 1, conversation: 'c1' }, { type: 'done', turn: 1 }]),
    });
    render(<ChatPanel dashboard="sales" usage={usage} context={() => ({ dashboard: 'sales', version: 'draft' })} />);
    const user = userEvent.setup({ delay: null });
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    await user.type(box, 'How is @sal');
    const menu = await screen.findByRole('listbox', { name: t('chat.mention.label') });
    await waitFor(() => expect(within(menu).getAllByRole('option')).toHaveLength(3));
    expect(within(menu).getAllByRole('option')[0]!.getAttribute('aria-selected')).toBe('true');
    expect(box.getAttribute('aria-activedescendant')).toBe(within(menu).getAllByRole('option')[0]!.id);
    // Down to the second one, and Enter picks it: the message is not sent.
    await user.keyboard('{ArrowDown}{Enter}');
    expect(box.value).toBe('How is @sales_raw ');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(server.to('POST /api/chat/c1/messages')).toHaveLength(0);
    // Escape closes the menu of another @ without closing anything else; the next Enter sends.
    await user.type(box, 'next to @');
    await screen.findByRole('listbox');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.type(box, 'returns{Enter}');
    await waitFor(() => expect(server.to('POST /api/chat/c1/messages')).toHaveLength(1));
    const sent = server.to('POST /api/chat/c1/messages')[0]!.body as { text: string; context: { mentions?: unknown } };
    expect(sent.text).toBe('How is @sales_raw next to @returns');
    expect(sent.context.mentions).toEqual([
      { kind: 'dataset', name: 'sales_raw' },
      { kind: 'guide', name: 'returns' },
    ]);
    // The list is read once.
    expect(server.to('GET /api/chat/mentions')).toHaveLength(1);
  });

  it('says when nothing has the name typed, and sends a message without mentions as before', async () => {
    const server = fakeServer({
      'GET /api/chat': () => ({ conversations: [] }),
      'GET /api/chat/mentions': () => known,
      'POST /api/chat': () => ({ id: 'c1' }),
      'POST /api/chat/c1/messages': () => eventStream([{ type: 'turn', turn: 1, conversation: 'c1' }, { type: 'done', turn: 1 }]),
    });
    render(<ChatPanel dashboard="sales" usage={usage} context={() => ({ dashboard: 'sales', version: 'draft' })} />);
    const user = userEvent.setup({ delay: null });
    await user.type(screen.getByRole('textbox'), 'Mail @zzz');
    expect(await screen.findByText(t('chat.mention.none'))).toBeTruthy();
    // With nothing to pick, Enter sends.
    await user.keyboard('{Enter}');
    await waitFor(() => expect(server.to('POST /api/chat/c1/messages')).toHaveLength(1));
    expect((server.to('POST /api/chat/c1/messages')[0]!.body as { context: object }).context).not.toHaveProperty('mentions');
  });
});
