/**
 * Selects drawn as shadcn's (styles.css, `appearance: base-select`) are as wide as
 * the option chosen, so choosing a shorter one would move what is beside them. The
 * browser's own select is as wide as its longest option; this gives each select that
 * width as its minimum, and measures again when its options or their words change
 * (another language) and once the fonts have loaded. Where the browser draws its own
 * select, nothing is done.
 *
 * The width goes in a custom property (--select-natural) that styles.css uses as a
 * minimum no wider than the select's box: a column, a table cell or a phone that
 * caps a select keeps its cap, and the select is cut there instead of pushing out.
 */

const measured = new WeakMap<HTMLSelectElement, string>();
let canvas: CanvasRenderingContext2D | null = null;

function widthOf(select: HTMLSelectElement) {
  const style = getComputedStyle(select);
  const texts = [...select.options].map((o) => o.text);
  const key = `${style.font}|${texts.join('\u0000')}`;
  if (measured.get(select) === key) return;
  measured.set(select, key);
  canvas ??= document.createElement('canvas').getContext('2d');
  if (!canvas) return;
  canvas.font = style.font;
  const widest = Math.max(0, ...texts.map((s) => canvas!.measureText(s).width));
  // The words, the padding and border on both sides, the gap and the chevron (16px), as styles.css draws them.
  const box =
    parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth) + parseFloat(style.columnGap || '0') + 16;
  select.style.setProperty('--select-natural', `${Math.ceil(widest + box + 1)}px`);
}

function all() {
  for (const select of document.querySelectorAll('select')) widthOf(select);
}

/**
 * The selects a change of the page touched: one added (alone or inside what was added), or one whose options or
 * their words changed. Anything else (a page drawn without selects, text streaming in the assistant's answers) is
 * no reason to measure a select again.
 */
export function selectsTouched(records: readonly MutationRecord[]): Set<HTMLSelectElement> {
  const touched = new Set<HTMLSelectElement>();
  for (const r of records) {
    const at = r.target instanceof Element ? r.target : r.target.parentElement;
    const inside = at?.closest('select');
    if (inside) touched.add(inside);
    if (r.type !== 'childList') continue;
    for (const node of r.addedNodes) {
      if (node instanceof HTMLSelectElement) touched.add(node);
      else if (node instanceof Element) for (const select of node.querySelectorAll('select')) touched.add(select);
    }
  }
  return touched;
}

export function sizeSelects() {
  if (typeof CSS === 'undefined' || !CSS.supports('appearance', 'base-select')) return;
  const pending = new Set<HTMLSelectElement>();
  let queued = false;
  const later = (selects: Iterable<HTMLSelectElement>) => {
    for (const select of selects) pending.add(select);
    if (queued || pending.size === 0) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      const now = [...pending];
      pending.clear();
      for (const select of now) if (select.isConnected) widthOf(select);
    });
  };
  new MutationObserver((records) => later(selectsTouched(records))).observe(document.body, { childList: true, subtree: true, characterData: true });
  void document.fonts.ready.then(() => {
    // The fonts changed the words' width: measure every select again.
    for (const select of document.querySelectorAll('select')) measured.delete(select);
    all();
  });
  later(document.querySelectorAll('select'));
}
