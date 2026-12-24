import { afterEach } from 'vitest';
import { cleanup, configure } from '@testing-library/react';
import { clearQueries } from '../../web/src/lib/query';
import { needTexts, setLanguage } from '../../web/src/i18n';
import { PARTS } from '../../web/src/locales/parts';

/*
 * The web app's tests run in jsdom, which lacks a few things a browser has and
 * the app or the frame use: they are filled in here with plain stand-ins.
 */

// Nothing is laid out in jsdom, so nothing ever resizes: observers are kept and never called.
class StillResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= StillResizeObserver as unknown as typeof ResizeObserver;

// No media query matches: screen, light colors, motion allowed.
window.matchMedia ??= (query: string) =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  }) as MediaQueryList;

// Nothing scrolls without layout: bringing an element into view does nothing.
Element.prototype.scrollIntoView ??= function scrollIntoView() {};

// Without layout, the text an element shows is its text content.
if (!('innerText' in HTMLElement.prototype)) {
  Object.defineProperty(HTMLElement.prototype, 'innerText', {
    configurable: true,
    get(this: HTMLElement) {
      return this.textContent ?? '';
    },
    set(this: HTMLElement, value: string) {
      this.textContent = value;
    },
  });
}

/*
 * What a test waits for on screen (findBy…, waitFor) may take a few seconds: alone it comes in milliseconds, but
 * with the whole suite on the machine a click, the typing and the answer that follows take more than the one
 * second the testing library gives by default.
 */
configure({ asyncUtilTimeout: 5_000 });

// The texts come in files of their own, with each page (i18n.ts): the tests draw any piece of any page, so every part
// is here before them, and comes with each language a test loads.
setLanguage('en');
await needTexts(...PARTS, 'errors');

afterEach(() => {
  // What one test read from its fake server is not another's.
  clearQueries();
  // Each test draws its own page; what one remembered in this browser is not the next one's.
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});
