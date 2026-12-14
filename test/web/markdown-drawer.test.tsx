import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../web/src/i18n';
import { Markdown, settled } from '../../web/src/Markdown';

/** The one drawer of Markdown: the chat and the wizard draw the assistant's text with it, the guide reader its files. */

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the assistant’s text', () => {
  it('has real headings under the panel’s, marks inside marks, and links that open only web pages', () => {
    const text = ['# Returns', '', '**See [the report](https://example.com/r) and `orders`** or [this](javascript:alert(1)).', '', '## Why'].join('\n');
    render(<Markdown text={text} variant="chat" />);
    expect(screen.getByRole('heading', { level: 3, name: 'Returns' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 4, name: 'Why' })).toBeTruthy();
    const link = screen.getByRole('link', { name: 'the report' });
    expect(link.getAttribute('href')).toBe('https://example.com/r');
    expect(link.getAttribute('target')).toBe('_blank');
    // Where it goes, whatever its words say.
    expect(link.getAttribute('title')).toBe('example.com');
    expect(link.closest('strong')).toBeTruthy();
    expect(screen.getByText('orders').tagName).toBe('CODE');
    expect(screen.queryByRole('link', { name: 'this' })).toBeNull();
    expect(document.body.textContent).toContain('or this.');
    expect(document.body.textContent).not.toContain('**');
  });

  it('keeps a line break inside a paragraph, and a table scrolls from the keyboard', () => {
    const { container } = render(<Markdown text={'One\nTwo\n\n| a | b |\n|---|--:|\n| x | 1 |'} variant="chat" />);
    expect(container.querySelector('p br')).toBeTruthy();
    const table = screen.getByRole('region', { name: t('markdown.table') });
    expect(table.tabIndex).toBe(0);
    expect(within(table).getByRole('cell', { name: '1' }).className).toBe('num');
  });

  it('gives a code block its language and a button that copies it', async () => {
    vi.stubGlobal('isSecureContext', true);
    const user = userEvent.setup({ delay: null });
    render(<Markdown text={'```sql\nSELECT 1\nFROM orders\n```'} variant="chat" />);
    expect(screen.getByText('SQL')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: t('connect.copy') }));
    expect(await navigator.clipboard.readText()).toBe('SELECT 1\nFROM orders');
    expect(await screen.findByRole('button', { name: t('connect.copied') })).toBeTruthy();
  });

  it('while it is written, waits for a mark to close instead of showing it raw', () => {
    const { container, rerender } = render(<Markdown text="Sales rose **sharp" variant="chat" streaming />);
    expect(container.textContent?.trim()).toBe('Sales rose');
    rerender(<Markdown text="Sales rose **sharply**" variant="chat" streaming />);
    expect(container.querySelector('strong')?.textContent).toBe('sharply');
  });
});

describe('settled', () => {
  it('takes off a mark the last line opened, from that mark on', () => {
    expect(settled('Up **sharp')).toBe('Up ');
    expect(settled('Up *a bit')).toBe('Up ');
    expect(settled('Run `SELECT')).toBe('Run ');
    expect(settled('See [the rep')).toBe('See ');
    expect(settled('See [the report](https://exa')).toBe('See ');
    expect(settled('A picture ![chart](https://exa')).toBe('A picture ');
  });

  it('leaves what is closed, what opens nothing, and earlier lines', () => {
    expect(settled('Up **sharply** and *more*')).toBe('Up **sharply** and *more*');
    expect(settled('2 * 3 is 6')).toBe('2 * 3 is 6');
    expect(settled('* a list item')).toBe('* a list item');
    expect(settled('Note [1] here')).toBe('Note [1] here');
    expect(settled('**open\nnext line')).toBe('**open\nnext line');
    expect(settled('`a` and **b')).toBe('`a` and **b');
  });

  it('takes nothing inside a code block being written', () => {
    expect(settled('```sql\nSELECT **x')).toBe('```sql\nSELECT **x');
    expect(settled('```')).toBe('```');
  });
});
