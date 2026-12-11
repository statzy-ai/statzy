import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import type { OutsidePage } from '../../../web/src/api';
import { PageFrame, pageAddressParts, steadySrc, usePageState, type PageState } from '../../../web/src/pages/dashboard/PageFrame';
import type { FramePayload } from '../../../web/src/pages/dashboard/payload';
import { PAGE_MAX_BYTES, pageUpload, PageUploadMenu } from '../../../web/src/pages/PageUpload';
import { fakeServer } from '../fake-server';

/*
 * A page made outside the platform, on the app's side: its frame, what it is
 * sent, what it may ask for; and how its files are read for an upload.
 */

const closed: OutsidePage = { src: '/page/abc.def/index.html', sandbox: 'allow-scripts allow-downloads', allowed: false };
const state: PageState = {
  data: { sales: { columns: [{ name: 'n', type: 'UInt64' }], rows: [[1]], truncated: false } },
  filters: {},
  locale: 'es-ES',
  currency: 'EUR',
  theme: 'dark',
  loading: false,
};

function setup(props: { page?: OutsidePage; state?: PageState | null } = {}) {
  const onRequest = vi.fn();
  const all = { page: props.page ?? closed, state: props.state === undefined ? state : props.state, onRequest };
  const view = render(<PageFrame {...all} />);
  const iframe = view.container.querySelector('iframe')!;
  const win = iframe.contentWindow!;
  const toFrame = vi.spyOn(win, 'postMessage').mockImplementation(() => undefined);
  const fromFrame = (data: unknown, source: MessageEventSource | null = win) =>
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { data, source }));
    });
  const rerender = (next: Partial<typeof all>) => view.rerender(<PageFrame {...all} {...next} />);
  return { iframe, onRequest, toFrame, fromFrame, rerender, sent: () => toFrame.mock.calls.map((c) => c[0]) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('PageFrame', () => {
  it('is a frame of the page’s own files, with the sandbox its files are served with', () => {
    const { iframe } = setup();
    expect(iframe.getAttribute('src')).toBe('/page/abc.def/index.html');
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts allow-downloads');
    expect(iframe.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(iframe.getAttribute('title')).toBe('Page made outside the platform');
    const open = setup({ page: { ...closed, sandbox: 'allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox', allowed: true } });
    expect(open.iframe.getAttribute('sandbox')).toContain('allow-popups');
  });

  it('gives the page its data once it is ready, and again when it changes', () => {
    const f = setup();
    expect(f.sent()).toEqual([]);
    f.fromFrame({ type: 'ready' });
    expect(f.sent()).toEqual([{ type: 'pt-page', state }]);
    f.rerender({ state: { ...state, loading: true } });
    expect(f.sent()).toEqual([
      { type: 'pt-page', state },
      { type: 'pt-page', state: { ...state, loading: true } },
    ]);
    // Another file of the page, or the page loaded again, in the same frame: it says it is ready, and gets the state.
    f.fromFrame({ type: 'ready' });
    expect(f.sent()).toHaveLength(3);
    expect(f.sent()[2]).toEqual({ type: 'pt-page', state: { ...state, loading: true } });
    // Another window saying it is ready is not the page.
    const g = setup({ state: null });
    g.fromFrame({ type: 'ready' }, null);
    g.rerender({ state });
    expect(g.sent()).toEqual([]);
  });

  it('takes the page’s height within bounds, and its requests only right after a click', () => {
    const f = setup();
    f.fromFrame({ type: 'height', height: 912.4 });
    expect(f.iframe.style.height).toBe('913px');
    f.fromFrame({ type: 'height', height: 10 ** 7 });
    expect(f.iframe.style.height).toBe('20000px');
    f.fromFrame({ type: 'height', height: 'tall' });
    expect(f.iframe.style.height).toBe('20000px');

    vi.stubGlobal('navigator', { ...navigator, userActivation: { isActive: false } });
    f.fromFrame({ type: 'drill', name: 'leads', inputs: { campaign: 'Spring' } });
    expect(f.onRequest).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', { ...navigator, userActivation: { isActive: true } });
    f.fromFrame({ type: 'drill', name: 'leads', inputs: { campaign: 'Spring', n: 3 } });
    f.fromFrame({ type: 'download', source: 'sales' });
    f.fromFrame({ type: 'navigate', to: 'https://elsewhere.example' });
    expect(f.onRequest.mock.calls.map((c) => c[0])).toEqual([
      { type: 'drill', name: 'leads', inputs: { campaign: 'Spring' } },
      { type: 'download', source: 'sales' },
    ]);
  });

  it('gets the state from what the dashboard’s frame would draw', () => {
    const payload: FramePayload = { html: '', data: state.data, filters: {}, theme: 'dark', locale: 'es-ES', currency: 'EUR' };
    expect(renderHook(() => usePageState(payload, false)).result.current).toEqual(state);
    expect(renderHook(() => usePageState(null, true)).result.current).toBeNull();
    // The placeholders of a dashboard's first load are not data for a page.
    expect(renderHook(() => usePageState({ ...payload, data: {}, skeleton: true }, true)).result.current).toBeNull();
  });
});

describe('reading a page to upload it', () => {
  const pick = (name: string, text: string, folder = '') => {
    const f = new File([text], name, { type: 'text/plain' });
    if (folder) Object.defineProperty(f, 'webkitRelativePath', { value: `${folder}/${name}` });
    return f;
  };

  it('sends each file by its path, a zip as it is, and nothing over the limit', async () => {
    const files = await pageUpload([pick('index.html', '<h1>Hi</h1>', 'report'), pick('app.js', 'go()', 'report')]);
    expect(files).toEqual({
      files: [
        { path: 'report/index.html', data: btoa('<h1>Hi</h1>') },
        { path: 'report/app.js', data: btoa('go()') },
      ],
      left: [],
    });
    expect(await pageUpload([pick('site.zip', 'PK')])).toEqual({ zip: btoa('PK'), left: [] });
    // Each file fits; together they are more than a page may weigh.
    const parts = Array.from({ length: 3 }, (_, i) => {
      const f = pick(`part-${i}.js`, 'x', 'report');
      Object.defineProperty(f, 'size', { value: 4 * 1024 * 1024 });
      return f;
    });
    await expect(pageUpload([pick('index.html', 'x', 'report'), ...parts])).rejects.toThrow('The page is larger than 10 MB.');
    const zip = new File(['x'], 'big.zip');
    Object.defineProperty(zip, 'size', { value: PAGE_MAX_BYTES + 1 });
    await expect(pageUpload([zip])).rejects.toThrow('The page is larger than 10 MB.');
  });

  it('uploads a folder over the draft it was opened on, and says what was left out here with what the server left out', async () => {
    const server = fakeServer({
      'POST /api/pages': () => ({
        name: 'sales',
        title: 'Sales',
        status: 'updated',
        version: 5,
        page: { bundle: 'b1', entry: 'index.html', files: 1, sites: [], allowed: true },
        skipped: [{ path: 'big.json', reason: 'too_large' }],
      }),
    });
    const onUploaded = vi.fn();
    const { container } = render(<PageUploadMenu name="sales" baseVersion={4} label="Replace" onUploaded={onUploaded} />);
    const folder = container.querySelector<HTMLInputElement>('input[webkitdirectory]')!;
    Object.defineProperty(folder, 'files', { value: [pick('index.html', '<h1>Hi</h1>', 'report'), pick('HEAD', 'x', 'report/.git')] });
    fireEvent.change(folder);
    await waitFor(() => expect(onUploaded).toHaveBeenCalled());
    expect(server.to('POST /api/pages')[0]!.body).toEqual({ files: [{ path: 'report/index.html', data: btoa('<h1>Hi</h1>') }], name: 'sales', base_version: 4 });
    expect(onUploaded.mock.calls[0]![0].skipped).toEqual([
      { path: 'report/.git/', reason: 'hidden' },
      { path: 'big.json', reason: 'too_large' },
    ]);
  });

  it('leaves out the files the server would, before measuring the page and counting its files', async () => {
    // A folder whose .git holds more than the page may weigh: the page itself is small.
    const objects = Array.from({ length: 3 }, (_, i) => {
      const f = pick(`pack-${i}`, 'x', 'report/.git/objects');
      Object.defineProperty(f, 'size', { value: PAGE_MAX_BYTES });
      return f;
    });
    const out = await pageUpload([pick('index.html', '<h1>Hi</h1>', 'report'), ...objects, pick('.DS_Store', 'x', 'report'), pick('notes.docx', 'x', 'report')]);
    expect(out.files).toEqual([{ path: 'report/index.html', data: btoa('<h1>Hi</h1>') }]);
    expect(out.left).toEqual([
      { path: 'report/.git/', reason: 'hidden' },
      { path: 'report/.DS_Store', reason: 'hidden' },
      { path: 'report/notes.docx', reason: 'type' },
    ]);
    // More files than a page may have is said before sending them.
    const many = Array.from({ length: 201 }, (_, i) => pick(`p${i}.html`, 'x', 'report'));
    await expect(pageUpload(many)).rejects.toThrow('A page has at most 200 files; this one has 201.');
  });
});

describe('the address of a page’s files', () => {
  /** A signed address as the server makes one: its files and when it ends, then a signature. */
  const address = (bundle: string, exp: number, sig: string, entry = 'index.html') =>
    `/page/${btoa(JSON.stringify({ b: bundle, e: exp })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.${sig}/${entry}`;

  it('stays the one loaded while it has an hour left, for the same files', () => {
    const now = 1_800_000_000;
    const kept = address('bundle1', now + 7200, 'a'.repeat(43));
    const signedAgain = address('bundle1', now + 9000, 'b'.repeat(43));
    expect(pageAddressParts(kept)).toEqual({ files: 'bundle1||index.html', exp: now + 7200 });
    expect(pageAddressParts('/page/abc.def/index.html')).toBeNull();
    expect(steadySrc(kept, signedAgain, now)).toBe(kept);
    // Under an hour left, other files, or another entry: the new one.
    expect(steadySrc(kept, signedAgain, now + 3700)).toBe(signedAgain);
    const other = address('bundle2', now + 9000, 'c'.repeat(43));
    expect(steadySrc(kept, other, now)).toBe(other);
    const entry = address('bundle1', now + 9000, 'b'.repeat(43), 'other.html');
    expect(steadySrc(kept, entry, now)).toBe(entry);
  });

  it('does not load the page again when the dashboard is read again', () => {
    const exp = Math.floor(Date.now() / 1000) + 7200;
    const first = { ...closed, src: address('bundle1', exp, 'a'.repeat(43)) };
    const { iframe, rerender } = setup({ page: first });
    rerender({ page: { ...first, src: address('bundle1', exp + 60, 'b'.repeat(43)) } });
    expect(document.querySelector('iframe')).toBe(iframe);
    expect(iframe.getAttribute('src')).toBe(first.src);
  });
});
