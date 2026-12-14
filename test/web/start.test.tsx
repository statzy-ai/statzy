import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { t } from '../../web/src/i18n';
import { Fail, fakeServer } from './fake-server';

/**
 * How the window starts (main.tsx): what it asks before it draws, and which
 * file draws the page. A dashboard opened from a link starts without the app
 * and without asking who is signed in; any other address starts the app.
 */

const options = () => ({ mail: false, locale: 'en-US', sso: null });

// jsdom loads no fonts: the selects that wait for them to measure again wait for nothing.
if (!('fonts' in document)) Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: Promise.resolve() } });

beforeEach(() => {
  // Each test starts the window afresh: main.tsx runs again, in an empty page.
  vi.resetModules();
  document.body.innerHTML = '<div id="root"></div>';
});

afterEach(() => {
  history.replaceState(null, '', '/');
  document.body.innerHTML = '';
});

/** Opens the window at an address, as the browser does. */
async function open(address: string) {
  history.replaceState(null, '', address);
  await import('../../web/src/main');
}

describe('how the window starts', () => {
  it('a dashboard opened from a link: only it, without asking who is signed in', async () => {
    const server = fakeServer({
      'GET /api/auth/options': options,
      'GET /api/shared/tok-1': () => new Fail(404, 'This link no longer works.', 'share.gone'),
    });
    await open('/s/tok-1');
    expect(await screen.findByText(t('shared.gone.title'))).toBeTruthy();
    // Asked (twice in development: React's strict mode runs effects twice).
    expect(server.to('GET /api/shared/tok-1').length).toBeGreaterThan(0);
    expect(server.to('GET /api/me')).toEqual([]);
    // The installation's language is still asked: the link opens in it.
    expect(server.to('GET /api/auth/options')).toHaveLength(1);
    expect(document.querySelector('nav')).toBeNull();
  });

  it('a dashboard inside another site asked for a language: neither who is signed in nor the options', async () => {
    const server = fakeServer({ 'GET /api/shared/tok-1': () => new Fail(404, 'This link no longer works.', 'share.gone') });
    await open('/embed/tok-1?lang=en');
    expect(await screen.findByText(t('shared.gone.title'))).toBeTruthy();
    expect(server.to('GET /api/me')).toEqual([]);
    expect(server.to('GET /api/auth/options')).toEqual([]);
  });

  it('any other address: the app, asking who is signed in at once', async () => {
    const server = fakeServer({
      'GET /api/auth/options': options,
      'GET /api/me': () => new Fail(401, 'Sign in first.', 'auth.required'),
    });
    await open('/d/sales');
    // Signed out: the sign-in page at the same address.
    expect(await screen.findByRole('heading', { name: t('login.title') })).toBeTruthy();
    expect(server.to('GET /api/me')).toHaveLength(1);
    expect(location.pathname).toBe('/d/sales');
  });

  it('a page whose file cannot be loaded says so, with a way to try again', async () => {
    fakeServer({ 'GET /api/auth/options': options, 'GET /api/me': () => new Fail(401, 'Sign in first.', 'auth.required') });
    vi.doMock('../../web/src/startApp', () => {
      throw new Error('Failed to fetch dynamically imported module');
    });
    try {
      await open('/');
      expect(await screen.findByRole('alert')).toBeTruthy();
      expect(screen.getByText(t('app.unreachable.title'))).toBeTruthy();
      expect(screen.getByRole('button', { name: t('common.retry') })).toBeTruthy();
    } finally {
      vi.doUnmock('../../web/src/startApp');
    }
  });
});
