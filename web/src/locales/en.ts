import { texts as start } from './en/start';
import { texts as view } from './en/view';
import { texts as common } from './en/common';
import { texts as home } from './en/home';
import { texts as dashboard } from './en/dashboard';
import { texts as chat } from './en/chat';
import { texts as data } from './en/data';
import { texts as settings } from './en/settings';
import { texts as account } from './en/account';

/**
 * English, the reference: every part together. Its type says which texts there are (MessageKey); the app loads each
 * part when a page needs it (i18n.ts), so only the tests and the checks read this file itself.
 */
export const en = { ...start, ...view, ...common, ...home, ...dashboard, ...chat, ...data, ...settings, ...account } as const;

export type MessageKey = keyof typeof en;
