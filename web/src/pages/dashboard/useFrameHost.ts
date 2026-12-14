import { useEffect, useRef, useState, type RefObject } from 'react';
import { frameMessage, type FromFrameType, type RenderMessage } from '../../../../src/shared/frame-protocol';
import { answerFrameRequest, toFrame } from '../../frameScripts';

/**
 * The page's side of a frame's start, for every frame the app holds: it answers the frame's requests for scripts
 * and data files, waits for it to be ready, sends what to draw (again whenever that changes) and follows its height
 * within bounds. The frame's other messages go to onMessage, with their type checked and their fields not: the
 * frame runs page code. Pass the message memoized: a new object draws again.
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
): { ready: boolean; height: number } {
  const [ready, setReady] = useState(false);
  const [height, setHeight] = useState(o.initialHeight ?? 240);
  const min = o.minHeight ?? 80;
  const max = o.maxHeight;
  const listener = useRef(o.onMessage);
  listener.current = o.onMessage;

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frame = ref.current?.contentWindow;
      if (!frame || event.source !== frame) return;
      if (answerFrameRequest(event.data, frame, ref.current?.getAttribute('src') ?? '')) return;
      const msg = frameMessage(event.data);
      if (!msg) return;
      const { type, fields } = msg;
      if (type === 'ready') setReady(true);
      else if (type === 'height') {
        const h = fields['height'];
        if (typeof h === 'number' && Number.isFinite(h)) setHeight(Math.min(Math.max(h, min), max));
      } else listener.current?.(type, fields);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [ref, min, max]);

  useEffect(() => {
    if (!ready || !o.message) return;
    toFrame(ref.current?.contentWindow, { type: 'render', ...o.message });
  }, [ready, o.message, ref]);

  return { ready, height };
}
