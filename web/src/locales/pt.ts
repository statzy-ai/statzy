import { texts as start } from './pt/start';
import { texts as view } from './pt/view';
import { texts as common } from './pt/common';
import { texts as home } from './pt/home';
import { texts as dashboard } from './pt/dashboard';
import { texts as chat } from './pt/chat';
import { texts as data } from './pt/data';
import { texts as settings } from './pt/settings';
import { texts as account } from './pt/account';
import { texts as errors } from './pt/errors';
import type { MessageKey } from './en';

/** Portuguese (Brazil), every part together: for the tests and the checks, not for the app (i18n.ts loads each part when a page needs it). */
export const pt: Partial<Record<MessageKey, string>> = { ...start, ...view, ...common, ...home, ...dashboard, ...chat, ...data, ...settings, ...account };

/** The server's errors, by code. */
export const errorsPt = errors;
