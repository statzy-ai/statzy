import { useEffect, useRef } from 'react';

/**
 * What is open over the page (a menu, a small form, a side panel, a dialog, a question), in the order it opened.
 * Escape closes the top-most only, whatever order the listeners were added in: a menu in a dialog closes before
 * the dialog, a question asked from a menu before the menu.
 *
 * A part of the page that uses the key itself (a field that clears, a list of suggestions that closes, an answer
 * that stops) says so with preventDefault, or stops it: then no layer closes. A layer may let the key pass (its
 * handler returns false, as a docked side panel does when the focus is elsewhere): the one under it is asked next.
 */
type Layer = { escape: (e: KeyboardEvent) => boolean | void };

const layers: Layer[] = [];

function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
  for (let i = layers.length - 1; i >= 0; i--) {
    if (layers[i]!.escape(e) !== false) {
      e.preventDefault();
      return;
    }
  }
}

/** How many layers are open: for tests. */
export function openLayers(): number {
  return layers.length;
}

/**
 * Puts a layer on the stack while `active`: Escape calls `escape` when it is the top-most (or every layer above it
 * let the key pass). Its handler is read when the key comes, so it may change from one draw to the next.
 */
export function useEscapeLayer(active: boolean, escape: (e: KeyboardEvent) => boolean | void): void {
  const handler = useRef(escape);
  useEffect(() => {
    handler.current = escape;
  });
  useEffect(() => {
    if (!active) return;
    const layer: Layer = { escape: (e) => handler.current(e) };
    if (!layers.length) document.addEventListener('keydown', onKey);
    layers.push(layer);
    return () => {
      const at = layers.indexOf(layer);
      if (at >= 0) layers.splice(at, 1);
      if (!layers.length) document.removeEventListener('keydown', onKey);
    };
  }, [active]);
}
