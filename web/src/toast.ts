/**
 * A short note over the app, drawn by App wherever the person is: the team changed in another window, a language
 * that could not be loaded, a tab that cannot be opened. Anything may show one; a note replaces the one shown, and
 * null takes it away. App gives every note the same place, the same live regions for screen readers, and the same
 * rule for going away (a note goes by itself after a while, a warning stays until dismissed).
 */
export interface Toast {
  tone: 'info' | 'warn';
  text: string;
}

const listeners = new Set<(toast: Toast | null) => void>();

export function showToast(toast: Toast | null) {
  for (const listener of [...listeners]) listener(toast);
}

/** Who draws the notes (App). */
export function onToast(listener: (toast: Toast | null) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
