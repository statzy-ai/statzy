import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { AnalysisAnswer as Answer } from '../../web/src/api';
import { applyLanguage, setLanguage } from '../../web/src/i18n';
import { en } from '../../web/src/locales/en';
import { AnalysisAnswer, loadEvidence } from '../../web/src/pages/AnalysisAnswer';
import { useFilterAddress } from '../../web/src/pages/dashboard/useFilterAddress';
import { useShownTheme } from '../../web/src/theme';
import { fakeServer } from './fake-server';

/** What follows a change made elsewhere: the theme, the language, the address of the conversation on screen; and the evidence kept. */

afterEach(() => {
  setLanguage('en');
  localStorage.clear();
  delete document.documentElement.dataset['theme'];
  history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const answer: Answer = { conclusion: 'campaign_6 sold the most.', findings: [], ruled_out: [], unverified: [], next_step: '', visuals: [] };

describe('an answer of the analysis assistant', () => {
  it('is drawn again in a new language, though nothing else changed', async () => {
    render(<AnalysisAnswer answer={answer} conversation="c1" onEvidence={() => undefined} turn={1} rating={{ up: 0, down: 0, mine: null, notes: [] }} />);
    expect(screen.getByText(en['ana.rate.ask'])).toBeTruthy();
    await act(async () => {
      await applyLanguage('es');
    });
    const { es } = await import('../../web/src/locales/es');
    expect(screen.getByText(es['ana.rate.ask']!)).toBeTruthy();
  });

  it('draws its charts in the theme the page shows now', async () => {
    document.documentElement.dataset['theme'] = 'light';
    const { result } = renderHook(() => useShownTheme());
    expect(result.current).toBe('light');
    act(() => {
      document.documentElement.dataset['theme'] = 'dark';
    });
    await waitFor(() => expect(result.current).toBe('dark'));
  });

  it('keeps the evidence read lately, not all of it for good', async () => {
    const server = fakeServer(
      Object.fromEntries(Array.from({ length: 62 }, (_, i) => [`GET /api/chat/lru/evidence/E${i}`, () => ({ columns: [], rows: [], truncated: false })])),
    );
    await loadEvidence('lru', 'E0');
    await loadEvidence('lru', 'E0');
    expect(server.to('GET /api/chat/lru/evidence/E0')).toHaveLength(1);
    for (let i = 1; i <= 60; i++) await loadEvidence('lru', `E${i}`);
    // Sixty others read since: E0, the one read longest ago, went, and is read again.
    await loadEvidence('lru', 'E0');
    expect(server.to('GET /api/chat/lru/evidence/E0')).toHaveLength(2);
  });
});

describe('the address of a dashboard', () => {
  it('keeps the assistant’s conversation on screen while it is open', () => {
    const props = { name: 'sales', query: new URLSearchParams(), version: undefined, tabs: [], shownVersion: 'v2', chat: 'c7' as string | null };
    const { rerender } = renderHook((p: typeof props) => useFilterAddress(p), { initialProps: props });
    expect(new URLSearchParams(location.search).get('chat')).toBe('c7');
    rerender({ ...props, chat: 'c8' });
    expect(new URLSearchParams(location.search).get('chat')).toBe('c8');
    rerender({ ...props, chat: null });
    expect(new URLSearchParams(location.search).has('chat')).toBe(false);
  });
});
