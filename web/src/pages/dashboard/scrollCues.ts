import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The ask bar tucks into a corner button while the page scrolls down, so it covers no chart, and comes back on the
 * way up, at the end of the page, or when it has the focus.
 */
export function useAskDock() {
  const askDock = useRef<HTMLDivElement | null>(null);
  const [askTucked, setAskTucked] = useState(false);
  // The dock as an element in state: listening starts when it is drawn and stops when it goes, not at every render
  // (which would also forget where the last scroll was).
  const [dockEl, setDockEl] = useState<HTMLDivElement | null>(null);
  const dockRef = useCallback((el: HTMLDivElement | null) => {
    askDock.current = el;
    setDockEl(el);
  }, []);
  useEffect(() => {
    const dock = dockEl;
    const scroller = dock?.closest<HTMLElement>('.content');
    if (!dock || !scroller) return;
    let last = scroller.scrollTop;
    const onScroll = () => {
      const top = scroller.scrollTop;
      const atEnd = top + scroller.clientHeight >= scroller.scrollHeight - 80;
      if (atEnd || top < 120 || dock.contains(document.activeElement)) setAskTucked(false);
      else if (top > last + 8) setAskTucked(true);
      else if (top < last - 8) setAskTucked(false);
      if (Math.abs(top - last) > 8) last = top;
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, [dockEl]);
  return { askDock, askTucked, dockRef };
}

/**
 * The title is said once: the page's heading while it is in view, the bar's breadcrumb once it scrolls under the
 * bar. Without IntersectionObserver the bar always says it, as before.
 */
export function useTitleInView() {
  const [titleEl, setTitleEl] = useState<HTMLHeadingElement | null>(null);
  const [titleInView, setTitleInView] = useState(typeof IntersectionObserver !== 'undefined');
  useEffect(() => {
    if (!titleEl || typeof IntersectionObserver === 'undefined') return;
    const scroller = titleEl.closest<HTMLElement>('.content');
    const bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topbar-height')) || 52;
    const observer = new IntersectionObserver(([entry]) => setTitleInView(Boolean(entry?.isIntersecting)), { root: scroller, rootMargin: `-${bar}px 0px 0px 0px` });
    observer.observe(titleEl);
    return () => observer.disconnect();
  }, [titleEl]);
  return { titleInView, titleRef: setTitleEl };
}
