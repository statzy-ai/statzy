import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { request } from '../../web/src/api/client';
import { clearQueries, FORMS, invalidate, invalidateOn, ON_OPEN, readQuery, setQueryData, useQuery, type QueryOptions } from '../../web/src/lib/query';
// The app's rules: which changes make which lists old.
import { installationOptions, startOptions, useComponents, useTemplates, useViews } from '../../web/src/queries';
import { account, api, views } from '../../web/src/api';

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

/** An answer the test gives when it wants. */
function later<T>() {
  let settle!: { resolve: (v: T) => void; reject: (e: unknown) => void };
  const promise = new Promise<T>((resolve, reject) => (settle = { resolve, reject }));
  return { promise, ...settle };
}

describe('what a page reads', () => {
  /** Reads that wait: each key asked keeps its answers to give, in the order they were asked. */
  function server() {
    const asked: { key: string; signal: AbortSignal; resolve: (v: string) => void; reject: (e: unknown) => void }[] = [];
    const ask = (key: string) => (signal: AbortSignal) => {
      const p = later<string>();
      asked.push({ key, signal, resolve: p.resolve, reject: p.reject });
      return p.promise;
    };
    return { asked, ask };
  }

  it('gives nothing of the old key once the key changes, even when an older answer comes late or the new one fails', async () => {
    const { asked, ask } = server();
    const { result, rerender } = renderHook(({ month }: { month: string }) => useQuery(['spent', month], ask(month)), { initialProps: { month: 'march' } });
    await act(async () => asked[0]!.resolve('March figures'));
    expect(result.current.data).toBe('March figures');
    rerender({ month: 'april' });
    expect(result.current).toMatchObject({ data: undefined, error: '', loading: true });
    rerender({ month: 'may' });
    await act(async () => asked[2]!.reject(new Error('Offline')));
    await act(async () => asked[1]!.resolve('April figures'));
    expect(result.current).toMatchObject({ data: undefined, error: 'Offline' });
  });

  it('keeps the last good value while reading again fails, and says why', async () => {
    let fail = false;
    const { result } = renderHook(() => useQuery(['answer'], () => (fail ? Promise.reject(new Error('Offline')) : Promise.resolve(42))));
    await waitFor(() => expect(result.current.data).toBe(42));
    fail = true;
    await act(() => result.current.reload());
    expect(result.current).toMatchObject({ data: 42, error: 'Offline' });
    fail = false;
    await act(() => result.current.reload());
    expect(result.current.error).toBe('');
  });

  it('shows what is kept and reads it again as the page opens; what a form starts from is never what was kept', async () => {
    const { asked, ask } = server();
    const open = (o: QueryOptions) => renderHook(() => useQuery(['page'], ask('page'), o));
    const list = open(ON_OPEN);
    await act(async () => asked[0]!.resolve('one'));
    list.unmount();
    const again = open(ON_OPEN);
    expect(again.result.current).toMatchObject({ data: 'one', refreshing: true });
    await act(async () => asked[1]!.resolve('two'));
    expect(again.result.current.data).toBe('two');
    again.unmount();
    clearQueries();

    const form = open(FORMS);
    await act(async () => asked[2]!.resolve('three'));
    expect(form.result.current.data).toBe('three');
    form.unmount();
    const next = open(FORMS);
    expect(next.result.current).toMatchObject({ data: undefined, loading: true });
    // Left before its answer came: the request is stopped, and what it brings is nobody's.
    next.unmount();
    expect(asked[3]!.signal.aborted).toBe(true);
    await act(async () => asked[3]!.resolve('four'));
    const last = open(FORMS);
    expect(last.result.current.data).toBeUndefined();
  });

  it('does not say to who comes back what failed before they left', async () => {
    const { asked, ask } = server();
    const first = renderHook(() => useQuery(['page'], ask('page')));
    await act(async () => asked[0]!.reject(new Error('Offline')));
    expect(first.result.current.error).toBe('Offline');
    first.unmount();
    const back = renderHook(() => useQuery(['page'], ask('page')));
    expect(back.result.current).toMatchObject({ error: '', loading: true });
    expect(asked).toHaveLength(2);
  });

  it('asks once when a page reads again the change it just made, and anew when nothing changed since', async () => {
    invalidateOn(/^\/api\/demo\/lists$/, ['lists']);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
    const { asked, ask } = server();
    const { result } = renderHook(() => useQuery(['lists'], ask('lists')));
    await act(async () => asked[0]!.resolve('one'));
    let done = false;
    await act(async () => {
      await request('POST', '/api/demo/lists');
      void result.current.reload().then(() => (done = true));
    });
    expect(asked).toHaveLength(2);
    expect(done).toBe(false);
    await act(async () => asked[1]!.resolve('two'));
    expect(done).toBe(true);
    expect(result.current.data).toBe('two');
    // Asked on purpose with nothing changed, or while a request older than the last change is on its way: a new one.
    await act(async () => void result.current.reload());
    expect(asked).toHaveLength(3);
    await act(async () => {
      await request('POST', '/api/demo/other');
      void result.current.reload();
    });
    expect(asked).toHaveLength(4);
    expect(asked[2]!.signal.aborted).toBe(true);
    vi.restoreAllMocks();
  });

  it('asks nothing for a page left while its change was being saved, which is read when it opens again', async () => {
    const { asked, ask } = server();
    const page = renderHook(() => useQuery(['page'], ask('page')));
    await act(async () => asked[0]!.resolve('one'));
    const { reload } = page.result.current;
    page.unmount();
    await act(() => reload());
    expect(asked).toHaveLength(1);
    renderHook(() => useQuery(['page'], ask('page')));
    expect(asked).toHaveLength(2);
  });

  it('forgets what nobody has shown for a while, and never what is on screen', async () => {
    vi.useFakeTimers();
    try {
      const { asked, ask } = server();
      const shown = renderHook(() => useQuery(['shown'], ask('shown')));
      const left = renderHook(() => useQuery(['left'], ask('left')));
      await act(async () => asked.forEach((a) => a.resolve(a.key)));
      left.unmount();
      vi.advanceTimersByTime(11 * 60_000);
      renderHook(() => useQuery(['new'], ask('new')));
      expect(shown.result.current.data).toBe('shown');
      expect(renderHook(() => useQuery(['left'], ask('left'))).result.current.data).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('what an action reads, outside the page', () => {
  it('takes what a page already read, and asks when there is nothing or it is old', async () => {
    const fn = vi.fn(async () => 'names');
    expect(await readQuery(['names'], fn, 60_000)).toBe('names');
    expect(await readQuery(['names'], fn, 60_000)).toBe('names');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(await readQuery(['names'], fn, 0)).toBe('names');
    expect(fn).toHaveBeenCalledTimes(2);
    // A page that shows the same key afterwards has it at once.
    expect(renderHook(() => useQuery(['names'], fn, { staleMs: 60_000 })).result.current.data).toBe('names');
  });

  it('gives nothing when it could not be read, and does not say so to the page that shows it next', async () => {
    const fails = vi.fn(async (): Promise<string> => {
      throw new Error('no answer');
    });
    expect(await readQuery(['names'], fails, 60_000)).toBeUndefined();
    const { result } = renderHook(() => useQuery(['names'], async () => 'names'));
    expect(result.current.error).toBe('');
    await waitFor(() => expect(result.current.data).toBe('names'));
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

  it('lists a dashboard’s saved views once for its menu and for a delivery, and again when one is saved', async () => {
    const list = vi.spyOn(views, 'list').mockResolvedValue({ views: [] });
    function Views({ name }: { name: string }) {
      const q = useViews('weekly');
      return <p data-testid={name}>{q.data ? 'ready' : 'waiting'}</p>;
    }
    render(
      <>
        <Views name="menu" />
        <Views name="delivery" />
      </>,
    );
    await waitFor(() => expect(screen.getByTestId('delivery').textContent).toBe('ready'));
    expect(list).toHaveBeenCalledTimes(1);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => ok({ view: {} }));
    await act(() => request('POST', '/api/dashboards/weekly/views', { name: 'North' }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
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
