import { t } from '../i18n';

/**
 * What a picked file holds. The browser reads it only now, from the person's disk: one moved, changed or deleted
 * since it was picked cannot be read any more, which the browser says in English and in its own terms.
 */
const readable = <T>(read: Promise<T>): Promise<T> =>
  read.catch(() => {
    throw new Error(t('common.fileUnreadable'));
  });

export const readText = (file: File): Promise<string> => readable(file.text());

export const readBytes = (file: File): Promise<ArrayBuffer> => readable(file.arrayBuffer());
