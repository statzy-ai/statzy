import { chat, isApiError, StreamInterrupted, type ChatEvent } from '../../api';

/** How often a turn another server process runs is read again, to see it end. */
export const ELSEWHERE_POLL_MS = 3_000;

/** Waits, or stops waiting when the signal aborts. */
export const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const stop = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal.addEventListener('abort', stop, { once: true });
  });

/**
 * Follows one turn of the assistant to its end, as the panel and the wizard do. `send` sends it; without it, the turn
 * already running is followed from its first event. When the connection breaks after something came, the turn is
 * followed again from the event after the last one seen; when another server process runs it, which this one cannot
 * follow, `elsewhere` waits for it to end there (true once it did, false when the page moved on, or the error that
 * kept it from reading the conversation). Anything else that ends it is thrown, as is the break itself when it could
 * not be followed again.
 */
export async function followTurn(o: {
  id: string;
  send?: (onEvent: (e: ChatEvent) => void, signal: AbortSignal) => Promise<void>;
  onEvent: (e: ChatEvent) => void;
  signal: AbortSignal;
  elsewhere: () => Promise<boolean | unknown>;
}): Promise<void> {
  let seen = 0;
  const handle = (e: ChatEvent) => {
    seen += 1;
    o.onEvent(e);
  };
  /** Follows the turn from an event on; `cause` is what is thrown when it cannot be (the break that led here). */
  const attach = async (from: number, cause?: unknown) => {
    try {
      await chat.attach(o.id, from, handle, o.signal);
    } catch (lost) {
      if (!isApiError(lost, 404) || o.signal.aborted) throw cause ?? lost;
      const waited = await o.elsewhere();
      if (o.signal.aborted) throw cause ?? lost;
      if (waited !== true && waited !== false) throw waited;
    }
  };
  if (!o.send) return attach(0);
  try {
    await o.send(handle, o.signal);
  } catch (err) {
    if (!(err instanceof StreamInterrupted) || seen === 0 || o.signal.aborted) throw err;
    await attach(seen, err);
  }
}

/** Reads the conversation every few seconds until its turn ends: true then. Stops, rejecting, when the signal aborts. */
export async function untilIdle(id: string, signal: AbortSignal): Promise<true> {
  while ((await chat.get(id)).running) await pause(ELSEWHERE_POLL_MS, signal);
  return true;
}
