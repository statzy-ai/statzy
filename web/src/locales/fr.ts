import { texts as start } from './fr/start';
import { texts as view } from './fr/view';
import { texts as common } from './fr/common';
import { texts as home } from './fr/home';
import { texts as dashboard } from './fr/dashboard';
import { texts as chat } from './fr/chat';
import { texts as data } from './fr/data';
import { texts as settings } from './fr/settings';
import { texts as account } from './fr/account';
import { texts as errors } from './fr/errors';
import type { MessageKey } from './en';

/** French, every part together: for the tests and the checks, not for the app (i18n.ts loads each part when a page needs it). */
export const fr: Partial<Record<MessageKey, string>> = { ...start, ...view, ...common, ...home, ...dashboard, ...chat, ...data, ...settings, ...account };

/** The server's errors, by code. */
export const errorsFr = errors;
