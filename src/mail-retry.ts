import type { Db } from './db.js';
import { enqueue, runDueJobs, type JobHandler } from './jobs.js';
import { log } from './log.js';
import type { Mailer, MailMessage } from './mail.js';

/**
 * Messages the mail server did not take at once (it was down, or slow), sent
 * again later by a job: a few times, further apart each time, so a mail
 * server that is away for a while loses none of them. Comment emails go this
 * way. A message with attachments never does: a job keeps text only.
 */

export const MAIL_RETRY_JOB = 'mail.retry';

/** The waits before each new try: a minute, five, half an hour, two hours. Past them the message is given up. */
const WAITS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];

/** A message without attachments: what a job can keep. */
export type PlainMessage = Omit<MailMessage, 'attachments'>;

/** Sends a message now; when the mail server does not take it, queues it to be sent again later. True when it went now. */
export async function sendOrRetry(db: Db, mailer: Mailer | undefined, message: PlainMessage, teamId?: string | null): Promise<boolean> {
  if (!mailer) return false;
  try {
    await mailer.send(message);
    return true;
  } catch (err) {
    log.warn('mail', 'The mail server did not take a message: it is sent again later', { error: err instanceof Error ? err.message : String(err) });
    try {
      await enqueue(db, { kind: MAIL_RETRY_JOB, teamId: teamId ?? null, payload: { message }, runAfter: new Date(Date.now() + WAITS[0]!) });
    } catch (queueErr) {
      log.error('mail', 'A message the mail server did not take could not be kept to send again', queueErr);
    }
    return false;
  }
}

/** One message sent again, as a job: a failure tries again after the next wait. */
export function mailRetryJob(mailer: Mailer): JobHandler<{ db: Db }> {
  return {
    kind: MAIL_RETRY_JOB,
    concurrency: 1,
    timeoutMs: 60_000,
    maxAttempts: WAITS.length,
    backoffMs: (attempt) => WAITS[Math.min(attempt, WAITS.length - 1)]!,
    async run(_services, job) {
      await mailer.send((job.payload as { message: PlainMessage }).message);
    },
  };
}

/** Sends the messages waiting to be sent again, checked every minute. */
export function startMailRetries(db: Db, mailer: Mailer, everyMs = 60_000): NodeJS.Timeout {
  const handler = mailRetryJob(mailer);
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    runDueJobs(db, { db }, [handler])
      .catch((err: unknown) => log.error('mail', 'Sending messages again failed', err))
      .finally(() => {
        running = false;
      });
  }, everyMs);
  timer.unref();
  return timer;
}
