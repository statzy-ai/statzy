import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * answerFrameRequest: the app page fetches what a dashboard frame needs to
 * start (scripts, stylesheet, fonts), and the data files its components draw
 * with, and posts them to the frame. The frame runs page code, so only the
 * files the server names are ever fetched.
 */

type Answer = typeof import('../../web/src/frameScripts').answerFrameRequest;
let answer: Answer;
let fetchMock: ReturnType<typeof vi.fn>;
let frame: { postMessage: ReturnType<typeof vi.fn> };

/** Lets every fetch and its reading settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(async () => {
  // Each test starts with an empty cache: the module keeps what it fetched for every frame after.
  vi.resetModules();
  answer = (await import('../../web/src/frameScripts')).answerFrameRequest;
  fetchMock = vi.fn(async (address: string) => (address.includes('broken') ? new Response('', { status: 503 }) : new Response(`text of ${address}`)));
  vi.stubGlobal('fetch', fetchMock);
  frame = { postMessage: vi.fn() };
});

/** The frame's address, as the page made it: the plugins it loads. */
const ADDRESS = '/frame?plugins=core%2Cmy_plugin-2%2Cfunnel%2Cdotted%2Cbroken';
const ask = (msg: unknown, address = ADDRESS) => answer(msg, frame as unknown as Window, address);
const script = (src: string, v = 'abc123') => ({ src, v });
const core = [script('/static/vendor/echarts.min.js'), script('/static/frame/frame.js'), script('/plugins/core/index.js')];

describe('answerFrameRequest', () => {
  it('only answers the frame asking for its scripts', () => {
    expect(ask(null)).toBe(false);
    expect(ask('scripts-needed')).toBe(false);
    expect(ask({ type: 'ready' })).toBe(false);
    expect(ask({ type: 'scripts-needed', scripts: core })).toBe(true);
  });

  it('fetches each script once per version, through the cache, and posts their texts in order', async () => {
    expect(ask({ type: 'scripts-needed', scripts: core })).toBe(true);
    await vi.waitFor(() => expect(frame.postMessage).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls).toEqual(core.map((s) => [`${s.src}?v=abc123`, { credentials: 'same-origin' }]));
    // An older frame asks for scripts only, and gets nothing else.
    expect(frame.postMessage).toHaveBeenCalledWith(
      { type: 'scripts', texts: core.map((s) => `text of ${s.src}?v=abc123`) },
      '*',
    );

    // The next frame, a dashboard's or a chart's, is answered from what was fetched.
    ask({ type: 'scripts-needed', scripts: core, style: null });
    await vi.waitFor(() => expect(frame.postMessage).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    // A new version is another file.
    ask({ type: 'scripts-needed', scripts: [script('/static/frame/frame.js', 'def456')] });
    await vi.waitFor(() => expect(frame.postMessage).toHaveBeenCalledTimes(3));
    expect(fetchMock).toHaveBeenLastCalledWith('/static/frame/frame.js?v=def456', { credentials: 'same-origin' });
  });

  it('hands over the stylesheet and the fonts as well, when the frame asks for them', async () => {
    const fonts = ['/assets/geist-latin-wght-normal-Ab12_cd.woff2', '/static/frame/space-grotesk-latin-500-normal.woff2'];
    ask({ type: 'scripts-needed', scripts: core, style: script('/static/frame/frame.css', 'css1'), fonts });
    await vi.waitFor(() => expect(frame.postMessage).toHaveBeenCalledTimes(1));
    const [message] = frame.postMessage.mock.calls[0]!;
    expect(message.css).toBe('text of /static/frame/frame.css?v=css1');
    expect(message.fonts).toHaveLength(2);
    expect(message.fonts[0]).toBeInstanceOf(ArrayBuffer);
    expect(new TextDecoder().decode(message.fonts[1])).toBe(`text of ${fonts[1]}`);
    // Font files carry a hash in their names: no version is added to them.
    expect(fetchMock).toHaveBeenCalledWith(fonts[0], { credentials: 'same-origin' });
  });

  it('fetches nothing a frame names outside the files it may have', async () => {
    const refused: unknown[] = [
      { type: 'scripts-needed' },
      { type: 'scripts-needed', scripts: [] },
      { type: 'scripts-needed', scripts: 'frame.js' },
      { type: 'scripts-needed', scripts: Array.from({ length: 21 }, () => script('/plugins/core/index.js')) },
      { type: 'scripts-needed', scripts: [script('https://evil.example/x.js')] },
      { type: 'scripts-needed', scripts: [script('//evil.example/x.js')] },
      { type: 'scripts-needed', scripts: [script('/api/me')] },
      { type: 'scripts-needed', scripts: [script('/plugins/core/../../api/x.js')] },
      { type: 'scripts-needed', scripts: [script('/plugins/core/a..js')] },
      { type: 'scripts-needed', scripts: [script('/plugins/core/.hidden.js')] },
      { type: 'scripts-needed', scripts: [script('/plugins/Core/index.js')] },
      { type: 'scripts-needed', scripts: [script('/plugins/core/index.json')] },
      { type: 'scripts-needed', scripts: [script('/static/frame/frame.js', 'a/b')] },
      { type: 'scripts-needed', scripts: [script('/static/frame/frame.js', 'x'.repeat(33))] },
      { type: 'scripts-needed', scripts: [{ src: '/static/frame/frame.js' }] },
      { type: 'scripts-needed', scripts: [null] },
      { type: 'scripts-needed', scripts: core, style: script('/static/frame/other.css', 'v') },
      { type: 'scripts-needed', scripts: core, style: 'frame.css' },
      { type: 'scripts-needed', scripts: core, fonts: '/assets/a.woff2' },
      { type: 'scripts-needed', scripts: core, fonts: ['/assets/a.ttf'] },
      { type: 'scripts-needed', scripts: core, fonts: ['/assets/../api/a.woff2'] },
      { type: 'scripts-needed', scripts: core, fonts: [42] },
      { type: 'scripts-needed', scripts: core, fonts: Array.from({ length: 21 }, (_, i) => `/assets/f${i}.woff2`) },
    ];
    for (const msg of refused) expect(ask(msg)).toBe(true);
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(frame.postMessage).not.toHaveBeenCalled();
  });

  it('accepts the scripts of any plugin by their path', async () => {
    ask({
      type: 'scripts-needed',
      scripts: [script('/plugins/my_plugin-2/lib/chart-v2.mjs'), script('/plugins/funnel/index.js'), script('/plugins/dotted/dist/v1.2/index.min.js')],
    });
    await vi.waitFor(() => expect(frame.postMessage).toHaveBeenCalledTimes(1));
  });

  it('fetches only the plugins and the team’s components the page put in the frame’s address', async () => {
    const own = '/api/components/own/pt-x-goal-ring/2.js';
    const address = `/frame?plugins=core&components=${encodeURIComponent(own)}&csha=abc`;
    const refused: unknown[] = [
      // A plugin the page did not name.
      { type: 'scripts-needed', scripts: [script('/plugins/funnel/index.js')] },
      // The team's draft, or another version, while the frame was given this one.
      { type: 'scripts-needed', scripts: [script('/api/components/own/draft.js')] },
      { type: 'scripts-needed', scripts: [script('/api/components/own/pt-x-goal-ring/1.js')] },
    ];
    for (const msg of refused) expect(ask(msg, address)).toBe(true);
    // Nothing of the team's in a frame given none.
    expect(ask({ type: 'scripts-needed', scripts: [script(own)] })).toBe(true);
    // Core comes with every frame, named or not.
    expect(ask({ type: 'scripts-needed', scripts: [script('/plugins/core/index.js')] }, '/frame?plugins=')).toBe(true);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fetchMock.mockClear();
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();

    ask({ type: 'scripts-needed', scripts: [...core, script(own)] }, address);
    // After core's own answer, this one.
    await vi.waitFor(() => expect(frame.postMessage).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenLastCalledWith(`${own}?v=abc123`, { credentials: 'same-origin' });
  });

  it('keeps only the latest version of each file', async () => {
    for (const v of ['v1', 'v2', 'v1']) {
      ask({ type: 'scripts-needed', scripts: [script('/static/frame/frame.js', v)] });
      await settle();
    }
    // The first version was let go when the second came: asked again, it is fetched again.
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(['/static/frame/frame.js?v=v1', '/static/frame/frame.js?v=v2', '/static/frame/frame.js?v=v1']);
  });

  it('posts nothing when a file cannot be fetched, and fetches it again for the next frame', async () => {
    const scripts = [script('/static/frame/frame.js'), script('/plugins/broken/index.js')];
    ask({ type: 'scripts-needed', scripts });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await settle();
    // The frame loads everything by address after a moment.
    expect(frame.postMessage).not.toHaveBeenCalled();
    ask({ type: 'scripts-needed', scripts });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock).toHaveBeenLastCalledWith('/plugins/broken/index.js?v=abc123', { credentials: 'same-origin' });
  });

  it('hands a component a data file of a plugin the frame names, by its request’s number', async () => {
    const address = '/frame?plugins=core%2Cmaps%2Cmap-spain';
    expect(ask({ type: 'file-needed', id: 7, src: '/plugin-files/map-spain/es-provinces', v: 'abc' }, address)).toBe(true);
    await vi.waitFor(() => expect(frame.postMessage).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith('/plugin-files/map-spain/es-provinces?v=abc', { credentials: 'same-origin' });
    expect(frame.postMessage).toHaveBeenCalledWith({ type: 'file', id: 7, text: 'text of /plugin-files/map-spain/es-provinces?v=abc' }, '*');
    // The next frame that asks is answered from what was fetched.
    ask({ type: 'file-needed', id: 1, src: '/plugin-files/map-spain/es-provinces', v: 'abc' }, address);
    await vi.waitFor(() => expect(frame.postMessage).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fetches no data file of a plugin the frame does not name, nor anything that is not one, and says why', async () => {
    const address = '/frame?plugins=core%2Cmaps';
    for (const src of ['/plugin-files/map-spain/es-provinces', '/plugins/maps/geo/world.json', '/plugin-files/maps/../core/x', '/api/me', 42]) {
      ask({ type: 'file-needed', id: 3, src, v: 'abc' }, address);
    }
    ask({ type: 'file-needed', id: 4, src: '/plugin-files/maps/world', v: '../x' }, address);
    // Without a number, there is nobody to answer.
    ask({ type: 'file-needed', src: '/plugin-files/maps/world', v: 'abc' }, address);
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(frame.postMessage.mock.calls.map(([m]) => m)).toEqual([
      ...Array.from({ length: 5 }, () => ({ type: 'file', id: 3, error: 'not a file of this frame' })),
      { type: 'file', id: 4, error: 'not a file of this frame' },
    ]);
  });

  it('tells the component when its file cannot be fetched', async () => {
    ask({ type: 'file-needed', id: 9, src: '/plugin-files/broken/shapes', v: 'abc' });
    await vi.waitFor(() => expect(frame.postMessage).toHaveBeenCalledTimes(1));
    expect(frame.postMessage).toHaveBeenCalledWith({ type: 'file', id: 9, error: '/plugin-files/broken/shapes?v=abc: 503' }, '*');
  });
});
