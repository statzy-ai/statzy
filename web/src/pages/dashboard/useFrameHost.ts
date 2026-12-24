import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { frameMessage, type FromFrameType, type RenderMessage } from '../../../../src/shared/frame-protocol';
import { answerFrameRequest, toFrame } from '../../frameScripts';

/**
 * The page's side of a frame's start, for every frame the app holds: it answers the frame's requests for scripts
 * and data files, waits for it to be ready, sends what to draw (again whenever that changes) and follows its height
 * within bounds. The frame's other messages go to onMessage, with their type checked and their fields not: the
 * frame runs page code. Pass the message memoized: a new object draws again.
 *
 * A frame holds one document for as long as its address stays. Another one in it means the page's code took the
 * frame somewhere else. Browsers refuse that, by the app's policy (frame-src 'self'). This is the second barrier:
 * once another document loads or says it is ready, `left` is true and nothing more is sent, since the window that
 * would read it is the same one. Show FrameLeft in the frame's place then: what it holds is not the platform's.
 */
export function useFrameHost(
  ref: RefObject<HTMLIFrameElement | null>,
  o: {
    message: Omit<RenderMessage, 'type'> | null;
    minHeight?: number;
    maxHeight: number;
    initialHeight?: number;
    /** Every other message of the protocol; the latest function given is called. */
    onMessage?: (type: Exclude<FromFrameType, 'ready' | 'height'>, fields: Record<string, unknown>) => void;
  },
): { ready: boolean; height: number; left: boolean; again: () => void } {
  const [ready, setReady] = useState(false);
  const [left, setLeft] = useState(false);
  const seen = useRef<{ window: Window; address: string; loads: number; readies: number; left: boolean } | null>(null);
  const [height, setHeight] = useState(o.initialHeight ?? 240);
  const min = o.minHeight ?? 80;
  const max = o.maxHeight;
  const listener = useRef(o.onMessage);
  listener.current = o.onMessage;

  /** What this frame has done at its address so far: nothing yet for a new frame, or for another address given to it. */
  const record = useCallback(() => {
    const window = ref.current?.contentWindow;
    if (!window) return null;
    const address = ref.current?.getAttribute('src') ?? '';
    if (seen.current?.window !== window || seen.current.address !== address) seen.current = { window, address, loads: 0, readies: 0, left: false };
    return seen.current;
  }, [ref]);
  /** Counts a document that loaded, or that says it is ready; false for a second one, which is not the platform's. */
  const first = useCallback(
    (what: 'loads' | 'readies'): boolean => {
      const now = record();
      if (!now) return false;
      now[what]++;
      if (now[what] < 2) return true;
      now.left = true;
      setLeft(true);
      setReady(false);
      return false;
    },
    [record],
  );

  // Heard on the document, so a frame that is drawn later counts too: a load does not bubble, but it can be captured.
  useLayoutEffect(() => {
    const onLoad = (event: Event) => {
      if (event.target === ref.current) first('loads');
    };
    document.addEventListener('load', onLoad, true);
    return () => document.removeEventListener('load', onLoad, true);
  }, [ref, first]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frame = ref.current?.contentWindow;
      if (!frame || event.source !== frame || record()?.left) return;
      if (answerFrameRequest(event.data, frame, ref.current?.getAttribute('src') ?? '')) return;
      const msg = frameMessage(event.data);
      if (!msg) return;
      const { type, fields } = msg;
      if (type === 'ready') {
        if (first('readies')) setReady(true);
      } else if (type === 'height') {
        const h = fields['height'];
        if (typeof h === 'number' && Number.isFinite(h)) setHeight(Math.min(Math.max(h, min), max));
      } else listener.current?.(type, fields);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [ref, min, max, record, first]);

  useEffect(() => {
    if (!ready || !o.message) return;
    toFrame(ref.current?.contentWindow, { type: 'render', ...o.message });
  }, [ready, o.message, ref]);

  const again = useCallback(() => {
    seen.current = null;
    setLeft(false);
  }, []);
  return { ready, height, left, again };
}
