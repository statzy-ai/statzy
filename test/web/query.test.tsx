import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { request } from '../../web/src/api/client';
import { clearQueries, invalidate, invalidateOn, setQueryData, useQuery } from '../../web/src/lib/query';
// The app's rules: which changes make which lists old.
import { installationOptions, startOptions, useComponents, useTemplates } from '../../web/src/queries';
import { account, api } from '../../web/src/api';

/** One read of the server per key, shared by whoever shows it, read again when invalidated. */

afterEach(() => clearQueries());

function Shows({ name, fn }: { name: string; fn: () => Promise<string> }) {
  const q = useQuery(['thing', 'demo'], fn);
  return <p data-testid={name}>{q.loading ? 'loading' : q.error || q.data}</p>;
}

describe('the query cache', () => {
  it('asks the server once for two parts that show the same key', async () => {
    const fn = vi.fn(async () => 'one');
    render(
      <>
        <Shows name="a" fn={fn} />
        <Shows name="b" fn={fn} />
      </>,
    );
    await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('one'));
    expect(screen.getByTestId('b').textContent).toBe('one');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('reads again what is shown when invalidated, by prefix; and takes an answer that already says it', async () => {
    let n = 0;
    const fn = vi.fn(async () => `v${++n}`);
    render(<Shows name="a" fn={fn} />);
    await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('v1'));
    act(() => invalidate(['thing']));
    await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('v2'));
    act(() => setQueryData<string>(['thing', 'demo'], () => 'set'));
    expect(screen.getByTestId('a').textContent).toBe('set');
    // Another prefix touches nothing.
    act(() => invalidate(['other']));
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('reads again what a successful change through the API touches, and nothing for a read or a failure', async () => {
    invalidateOn(/^\/api\/demo\/things(\/|$)/, ['thing']);
    const answers: Record<string, number> = { 'POST /api/demo/things': 200, 'GET /api/demo/things': 200, 'PUT /api/demo/things/x': 400, 'POST /api/demo/other': 200 };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const status = answers[`${init?.method ?? 'GET'} ${String(input)}`] ?? 404;
      return new Response(JSON.stringify(status === 200 ? { ok: true } : { error: 'no' }), { status, headers: { 'content-type': 'application/json' } });
    });
    let n = 0;
    const fn = vi.fn(async () => `v${++n}`);
    render(<Shows name="a" fn={fn} />);
    await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('v1'));
    await act(() => request('GET', '/api/demo/things'));
    await act(() => request('POST', '/api/demo/other'));
    await act(() => request('PUT', '/api/demo/things/x').catch(() => undefined));
    expect(fn).toHaveBeenCalledTimes(1);
    await act(() => request('POST', '/api/demo/things'));
    await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('v2'));
    vi.restoreAllMocks();
  });

  it('does not keep an answer asked before the key was invalidated or set, and asks again', async () => {
    const waiting: ((v: string) => void)[] = [];
    const fn = vi.fn(() => new Promise<string>((done) => waiting.push(done)));
    render(<Shows name="a" fn={fn} />);
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
    // A change lands while the first read is on its way: a new read is asked, and the first one's answer is old.
    act(() => invalidate(['thing']));
    expect(fn).toHaveBeenCalledTimes(2);
    await act(async () => waiting[1]!('after the change'));
    await act(async () => waiting[0]!('before the change'));
    expect(screen.getByTestId('a').textContent).toBe('after the change');
    // An answer set from a change is newer than a read asked before it: that read is not kept, and asked again.
    act(() => invalidate(['thing']));
    expect(fn).toHaveBeenCalledTimes(3);
    act(() => setQueryData<string>(['thing', 'demo'], () => 'set'));
    await act(async () => waiting[2]!('older than the set'));
    expect(screen.getByTestId('a').textContent).toBe('set');
    expect(fn).toHaveBeenCalledTimes(4);
    await act(async () => waiting[3]!('read after the set'));
    expect(screen.getByTestId('a').textContent).toBe('read after the set');
    // With nothing on its way, a set answer is fresh: nothing is asked.
    act(() => setQueryData<string>(['thing', 'demo'], () => 'set again'));
    expect(screen.getByTestId('a').textContent).toBe('set again');
    expect(fn).toHaveBeenCalledTimes(4);
  });

  it('moves what is shown to the new entries when everything is forgotten', async () => {
    let n = 0;
    const fn = vi.fn(async () => `v${++n}`);
    render(<Shows name="a" fn={fn} />);
    await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('v1'));
    act(() => clearQueries());
    await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('v2'));
    // And it listens to the new entry: an invalidation reaches it.
    act(() => invalidate(['thing']));
    await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('v3'));
  });

  it('reads the dashboard lists again when the sample data makes a dashboard', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ created: true }), { status: 200, headers: { 'content-type': 'application/json' } }));
    let n = 0;
    const fn = vi.fn(async () => `v${++n}`);
    function Lists() {
      const q = useQuery(['dashboards', 'demo', 'mine'], fn);
      return <p data-testid="lists">{q.data}</p>;
    }
    render(<Lists />);
    await waitFor(() => expect(screen.getByTestId('lists').textContent).toBe('v1'));
    await act(() => request('POST', '/api/files/sample', { language: 'en' }));
    await waitFor(() => expect(screen.getByTestId('lists').textContent).toBe('v2'));
    vi.restoreAllMocks();
  });

  it('says why it could not read, and forgets everything when cleared', async () => {
    const fn = vi.fn(async () => {
      throw new Error('down');
    });
    const view = render(<Shows name="a" fn={fn} />);
    await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('down'));
    view.unmount();
    clearQueries();
    render(<Shows name="a" fn={async () => 'back'} />);
    await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('back'));
  });
});

describe('the reads several pages share', () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

  it('asks for the template gallery once for the library and the wizard, and again when a plugin is turned on for the team', async () => {
    const templates = vi.spyOn(api, 'templates').mockResolvedValue({ team: [], shared: [], plugins: [] });
    function Gallery({ name }: { name: string }) {
      const q = useTemplates(true);
      return <p data-testid={name}>{q.data ? 'ready' : 'waiting'}</p>;
    }
    render(
      <>
        <Gallery name="library" />
        <Gallery name="wizard" />
      </>,
    );
    await waitFor(() => expect(screen.getByTestId('wizard').textContent).toBe('ready'));
    expect(templates).toHaveBeenCalledTimes(1);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => ok({ ok: true }));
    await act(() => request('PUT', '/api/admin/teams/acme/sales/plugins/funnel'));
    await waitFor(() => expect(templates).toHaveBeenCalledTimes(2));
    // Making a dashboard a template changes the gallery too.
    await act(() => request('PUT', '/api/dashboards/weekly/template', {}));
    await waitFor(() => expect(templates).toHaveBeenCalledTimes(3));
    vi.restoreAllMocks();
  });

  it('keeps the components for every part of the studio, and reads them again when a team’s own one is approved', async () => {
    const components = vi.spyOn(api, 'components').mockResolvedValue({ components: [] });
    function Specs({ name }: { name: string }) {
      const q = useComponents(true);
      return <p data-testid={name}>{q.data ? 'ready' : 'waiting'}</p>;
    }
    render(
      <>
        <Specs name="controls" />
        <Specs name="card" />
      </>,
    );
    await waitFor(() => expect(screen.getByTestId('card').textContent).toBe('ready'));
    expect(components).toHaveBeenCalledTimes(1);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => ok({ tag: 'pt-x-a', versions: [] }));
    await act(() => request('POST', '/api/admin/teams/acme/sales/components/pt-x-a/2/review', { decision: 'approve' }));
    await waitFor(() => expect(components).toHaveBeenCalledTimes(2));
    vi.restoreAllMocks();
  });

  it('gives the sign-in page the options the start asked for, once, and asks afresh after that', async () => {
    const options = vi.spyOn(account, 'options').mockResolvedValue({ mail: true, locale: 'en-US', sso: null });
    const started = startOptions();
    expect(installationOptions()).toBe(started);
    expect(options).toHaveBeenCalledTimes(1);
    await installationOptions();
    expect(options).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
  });
});
