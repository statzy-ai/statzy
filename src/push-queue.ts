/**
 * A push waiting to be sent is a job of this kind (its subject: the notification). Kept apart from push.ts, which
 * sends them: whatever tells people something queues a push without loading how one is encrypted and sent.
 */
export const PUSH_JOB = 'push';

let wake: (() => void) | null = null;

/** What sends the waiting pushes in this process, when it does (startPush); null: the next tick of another does. */
export function onPushQueued(send: (() => void) | null): void {
  wake = send;
}

/** Sends the pushes waiting soon, instead of at the next tick: a mention should not wait. */
export function pushSoon(): void {
  wake?.();
}
