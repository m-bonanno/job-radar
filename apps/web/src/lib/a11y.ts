// Accessibility helpers: where the keyboard focus goes when what holds it leaves the page, and the page
// title. Pure functions, tested in apps/web/test; the hook that uses the DOM is hooks/useReturnFocus.ts.

/**
 * Where the focus goes when the item `id` left a list: in the order the list had before (`before`), the
 * first item after it that is still there (`now`), else the nearest one before it
 */
export function nextInList<T>(before: readonly T[], now: readonly T[], id: T): T | undefined {
  const i = before.indexOf(id);
  if (i < 0) return undefined;
  const there = new Set(now);
  return before.slice(i + 1).find((x) => there.has(x)) ?? before.slice(0, i).reverse().find((x) => there.has(x));
}

/**
 * The element marked `data-<kind>="<key>"` inside `root`, where the focus goes after a control removed itself (#166);
 * undefined when there is none (the caller falls back to a field or a button). Compared as text, so any key works.
 */
export function focusTarget(root: ParentNode | null, kind: string, key: string | undefined): HTMLElement | undefined {
  if (!root || key === undefined) return undefined;
  return [...root.querySelectorAll<HTMLElement>(`[data-${kind}]`)].find((e) => e.getAttribute(`data-${kind}`) === key);
}

/** The focus was lost: on nothing, or on the page itself (the focused control was removed or disabled) */
export const focusLost = (active: unknown, body: unknown): boolean => active === null || active === body;

/** The browser tab's title: the section on screen first, so a tab list or a screen reader tells them apart */
export const pageTitle = (section: string): string => `${section} · Job Radar`;
