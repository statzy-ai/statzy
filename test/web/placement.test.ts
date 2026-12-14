import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { keepInside } from '../../web/src/ui';

/**
 * A floating panel stays inside what would cut it off: jsdom draws nothing, so the boxes say where they are, and
 * the panel's own box follows the width and height it is held to.
 */

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

function setSize(el: Element, name: 'clientWidth' | 'clientHeight', value: number) {
  Object.defineProperty(el, name, { configurable: true, value });
}

/** A window of 1000 × 800, a box that cuts off what spills out of it, a button in it and its panel. */
function place(box: { left: number; top: number; width: number; height: number }, button: { left: number; top: number }, panel: { width: number; height: number }, overflow = 'hidden') {
  const clip = document.createElement('div');
  clip.style.overflowX = overflow;
  clip.style.overflowY = overflow;
  clip.getBoundingClientRect = () => rect(box.left, box.top, box.width, box.height);
  setSize(clip, 'clientWidth', box.width);
  setSize(clip, 'clientHeight', box.height);
  const wrap = document.createElement('div');
  wrap.getBoundingClientRect = () => rect(button.left, button.top, 80, 30);
  const el = document.createElement('div');
  // Drawn below its button and from its start, as styles.css places it; moved and held by its inline style.
  el.getBoundingClientRect = () => {
    const width = el.style.maxWidth ? Math.min(panel.width, parseFloat(el.style.maxWidth)) : panel.width;
    const height = el.style.maxHeight ? Math.min(panel.height, parseFloat(el.style.maxHeight)) : panel.height;
    const shift = el.style.translate ? parseFloat(el.style.translate) : 0;
    const top = el.style.bottom ? button.top - 6 - height : button.top + 36;
    return rect(button.left + shift, top, width, height);
  };
  wrap.append(el);
  clip.append(wrap);
  document.body.append(clip);
  return el;
}

beforeEach(() => {
  setSize(document.documentElement, 'clientWidth', 1000);
  setSize(document.documentElement, 'clientHeight', 800);
});

afterEach(() => {
  document.body.innerHTML = '';
  delete (document.documentElement as unknown as Record<string, unknown>)['clientWidth'];
  delete (document.documentElement as unknown as Record<string, unknown>)['clientHeight'];
});

describe('a floating panel', () => {
  it('that fits stays below its button, as it was', () => {
    const el = place({ left: 0, top: 0, width: 1000, height: 800 }, { left: 100, top: 100 }, { width: 300, height: 200 });
    expect(keepInside(el)).toBe('below');
    expect(el.style.translate).toBe('');
    expect(el.style.bottom).toBe('');
    expect(el.style.maxHeight).toBe('');
  });

  it('comes in from the edge of the box that cuts it off, and is narrowed when wider than it', () => {
    const fits = place({ left: 600, top: 0, width: 400, height: 800 }, { left: 620, top: 100 }, { width: 380, height: 200 });
    keepInside(fits);
    // 620 + 380 ends on the box's edge: not cut off, it stays beside its button.
    expect(fits.style.translate).toBe('');
    const el = place({ left: 500, top: 0, width: 500, height: 800 }, { left: 620, top: 100 }, { width: 390, height: 200 });
    keepInside(el);
    // 620 + 390 = 1010, past the box's 1000: in to 8 px from it (jsdom writes "-18px 0" as "-18px").
    expect(el.style.translate).toMatch(/^-18px/);
    const wide = place({ left: 600, top: 0, width: 300, height: 800 }, { left: 620, top: 100 }, { width: 380, height: 200 });
    keepInside(wide);
    expect(wide.style.maxWidth).toBe('284px');
  });

  it('opens above its button near the bottom, where there is more room, and keeps that side', () => {
    const el = place({ left: 0, top: 0, width: 1000, height: 800 }, { left: 100, top: 700 }, { width: 300, height: 300 });
    expect(keepInside(el)).toBe('above');
    expect(el.style.top).toBe('auto');
    expect(el.style.bottom).toBe('calc(100% + 6px)');
    expect(el.style.maxHeight).toBe('');
    expect(keepInside(el, 'above')).toBe('above');
  });

  it('stays below in a page that scrolls, which scrolls to the rest of it', () => {
    const el = place({ left: 0, top: 0, width: 1000, height: 800 }, { left: 100, top: 700 }, { width: 300, height: 300 }, 'auto');
    expect(keepInside(el)).toBe('below');
    expect(el.style.bottom).toBe('');
    expect(el.style.maxHeight).toBe('');
  });

  it('is never taller than the room on its side: it scrolls instead', () => {
    const el = place({ left: 0, top: 0, width: 1000, height: 800 }, { left: 100, top: 300 }, { width: 300, height: 700 });
    // 456 px below (800 - 330 - 6 - 8), 286 above (300 - 6 - 8): below, held to 456.
    expect(keepInside(el)).toBe('below');
    expect(el.style.maxHeight).toBe('456px');
    expect(el.style.overflowY).toBe('auto');
  });
});
