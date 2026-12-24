import { texts as start } from './es/start';
import { texts as view } from './es/view';
import { texts as common } from './es/common';
import { texts as home } from './es/home';
import { texts as dashboard } from './es/dashboard';
import { texts as chat } from './es/chat';
import { texts as data } from './es/data';
import { texts as settings } from './es/settings';
import { texts as account } from './es/account';
import { texts as errors } from './es/errors';
import type { MessageKey } from './en';

/** Spanish, every part together: for the tests and the checks, not for the app (i18n.ts loads each part when a page needs it). */
export const es: Partial<Record<MessageKey, string>> = { ...start, ...view, ...common, ...home, ...dashboard, ...chat, ...data, ...settings, ...account };

/** The server's errors, by code. */
export const errorsEs = errors;
