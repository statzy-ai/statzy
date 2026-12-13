import { useEffect, useMemo, useRef, useState } from 'react';
import type { OutsidePage } from '../../api';
import { t } from '../../i18n';
import { frameRequest, userActed, type FrameRequest } from './frame';
import type { FramePayload } from './payload';

/** What a page address names (its files: bundle, link and entry) and when its token ends, in seconds; null when it is not one. */
export function pageAddressParts(src: string): { files: string; exp: number } | null {
  const m = /^\/page\/([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+\/(.+)$/.exec(src);
  if (!m) return null;
  try {
    const body = JSON.parse(atob(m[1]!.replace(/-/g, '+').replace(/_/g, '/'))) as { b?: unknown; e?: unknown; l?: unknown };
    return typeof body.e === 'number' ? { files: `${String(body.b)}|${String(body.l ?? '')}|${m[2]}`, exp: body.e } : null;
  } catch {
    return null;
  }
}

/**
 * The address the frame keeps: the dashboard read again signs the same files anew, and loading them again would
 * lose what the person chose inside the page. The one it has stays while it has an hour left.
 */
export function steadySrc(kept: string, next: string, nowSeconds = Date.now() / 1000): string {
  if (kept === next) return next;
  const a = pageAddressParts(kept);
  const b = pageAddressParts(next);
  return a && b && a.files === b.files && a.exp - nowSeconds > 3600 ? kept : next;
}

/** What a page made outside the platform gets: its data with the filters it was read with, and how to show it. */
export interface PageState {
  data: FramePayload['data'];
  filters: FramePayload['filters'];
  locale: string;
  currency: string;
  theme: 'light' | 'dark';
  /** New data is on its way. */
  loading: boolean;
}

/**
 * The page's state from what the dashboard's frame would draw: the same data,
 * filters and look. The placeholders a dashboard shows while its first data
 * comes are nothing to a page: it waits for the data itself.
 */
export function usePageState(payload: FramePayload | null, loading: boolean): PageState | null {
  return useMemo(
    () =>
      payload && !payload.skeleton
        ? { data: payload.data, filters: payload.filters, locale: payload.locale, currency: payload.currency ?? 'USD', theme: payload.theme, loading }
        : null,
    [payload, loading],
  );
}

/**
 * A page made outside the platform, in a frame of its own. Its files come
 * from an address that sandboxes them (an opaque origin: none of the app's
 * session, cookies or API); the frame's sandbox gives the same flags. The page
 * gets its data from here. Right after a click it may ask what a dashboard's
 * frame asks (frameRequest): open a detail list, download a source, open a
 * link, or set the filters and the tab above it. It also says how tall it is.
 */
export function PageFrame({ page, state, onRequest }: { page: OutsidePage; state: PageState | null; onRequest: (r: FrameRequest) => void }) {
  const ref = useRef<HTMLIFrameElement>(null);
  // The document in the frame said it is ready: it gets each new state as it comes.
  const ready = useRef(false);
  const [height, setHeight] = useState(480);
  // The same files in the same sandbox keep the address the frame loaded (see steadySrc).
  const [shown, setShown] = useState({ src: page.src, sandbox: page.sandbox });
  const src = shown.sandbox === page.sandbox ? steadySrc(shown.src, page.src) : page.src;
  if (src !== shown.src || page.sandbox !== shown.sandbox) setShown({ src, sandbox: page.sandbox });
  const handler = useRef(onRequest);
  handler.current = onRequest;
  const current = useRef(state);
  current.current = state;

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!ref.current || event.source !== ref.current.contentWindow) return;
      const msg = event.data as Record<string, unknown> | null;
      if (!msg || typeof msg !== 'object') return;
      if (msg['type'] === 'ready') {
        // Each document says it is ready, another file of the page or the page loaded again in the same frame too:
        // each gets the state at once.
        ready.current = true;
        if (current.current) ref.current.contentWindow?.postMessage({ type: 'pt-page', state: current.current }, '*');
      }
      else if (msg['type'] === 'height' && typeof msg['height'] === 'number' && Number.isFinite(msg['height'])) {
        setHeight(Math.min(Math.max(Math.ceil(msg['height']), 160), 20_000));
      } else {
        const request = frameRequest(msg);
        if (request && userActed()) handler.current(request);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Other files (another version, an upload): the page starts over and says again when it is ready.
  useEffect(() => {
    ready.current = false;
  }, [src]);

  useEffect(() => {
    // The frame has an opaque origin, so the target origin cannot be named; the message goes to this frame only.
    if (ready.current && state) ref.current?.contentWindow?.postMessage({ type: 'pt-page', state }, '*');
  }, [state]);

  return (
    <iframe
      ref={ref}
      key={src}
      className="dash-frame page-frame"
      title={t('page.frameTitle')}
      sandbox={page.sandbox}
      src={src}
      referrerPolicy="no-referrer"
      style={{ height }}
    />
  );
}
