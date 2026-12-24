/**
 * The interface's texts, in parts: a page loads the ones it shows, not every text of the app (i18n.ts, withTexts).
 * English says which texts there are (en/); each language has a file for each part, with the same keys in the same
 * order, and one more for the server's errors, which come in English.
 *
 * A new text goes in the part of the page that shows it; in `common` when more than one part of the app shows it, and
 * in `start` when the sidebar, the tabs or the sign-in page do. test/web/texts-by-page.test.ts says when a page shows
 * a text of a part it does not load.
 */
export const PARTS = ['start', 'view', 'common', 'home', 'dashboard', 'chat', 'data', 'settings', 'account'] as const;

/** A part of the texts, or the server's errors by code. */
export type TextPart = (typeof PARTS)[number] | 'errors';

/** A part in another language: its keys are the English ones'. One that is missing is shown in English (vite.texts.ts) and listed by `pnpm run texts`. */
export type Translated<English> = { [Key in keyof English]?: string };
