/** How long the page must stay unchanged before scrolling, and the longest wait */
const QUIET_MS = 150;
const MAX_WAIT_MS = 2000;

/**
 * Scroll to an element of the tab just opened, by id. The tab renders after the click and its sections
 * often after their data loads (which also moves the ones below), so this waits until the page stops
 * changing, or two seconds at most. Focus moves there too, for the keyboard and screen readers.
 */
export function revealSection(id: string): void {
  let quiet: number | undefined;
  const observer = new MutationObserver(() => settle());
  const limit = window.setTimeout(() => done(), MAX_WAIT_MS);
  function settle() {
    window.clearTimeout(quiet);
    quiet = window.setTimeout(done, QUIET_MS);
  }
  function done() {
    observer.disconnect();
    window.clearTimeout(quiet);
    window.clearTimeout(limit);
    const el = document.getElementById(id);
    if (!el) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    el.focus({ preventScroll: true });
  }
  observer.observe(document.body, { childList: true, subtree: true });
  settle();
}
