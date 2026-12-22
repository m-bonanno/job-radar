// The desktop app's window (#113) has no title bar of the system's: the page's header is it. The app marks its page
// with <html data-desktop="mac|windows|linux"> before the page's own scripts run; in a browser there is no mark and
// none of this shows. On a Mac the system's three buttons stay, over the header; on Windows and Linux the header
// draws its own, which ask the app over Tauri's IPC (the page may use only these window commands: apps/desktop).

export type Desktop = 'mac' | 'windows' | 'linux';

/** The system the app's window runs on, from the page's mark; null in a browser */
export function desktopOf(root: { dataset: Record<string, string | undefined> }): Desktop | null {
  const mark = root.dataset.desktop;
  return mark === 'mac' || mark === 'windows' || mark === 'linux' ? mark : null;
}

/** This page is in the desktop app's window (the mark is set before the page's scripts run) */
export function inAppWindow(): boolean {
  return typeof document !== 'undefined' && desktopOf(document.documentElement) !== null;
}

/**
 * What scrolls the page: in the app's window the box under the header (shell.css, #163), so the header and its buttons
 * reach the window's edge and the scroll bar starts under them; in a browser, and on «Chi sei?», the document
 */
export function pageScroller(doc: Pick<Document, 'documentElement' | 'querySelector' | 'scrollingElement'> = document): Element {
  return (desktopOf(doc.documentElement) && doc.querySelector('#root > .scroller')) || doc.scrollingElement || doc.documentElement;
}

/** A line of the arrows, as browsers scroll it; a page is the box's height less one */
const LINE_PX = 40;

/** Where the keys are the field's own (the profile's menu in the header) */
const FIELDS = 'input, select, textarea, [contenteditable]';

/** Where a key pressed outside the box that scrolls lands: on nothing (the page's body), or on the header */
export type KeyPlace = 'nothing' | 'header';

/**
 * How a key scrolls the page when it lands outside the box under the header, which browsers scroll only once the focus
 * is in it: from nothing, the keys of a page (Pagina giù/su, Spazio, the arrows, Inizio, Fine); from the header only
 * Pagina giù/su, as its buttons and its menu keep Spazio and the arrows. null: the key is not one of those
 */
export function pageKey(
  key: { key: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean },
  on: KeyPlace,
  page: { clientHeight: number; scrollHeight: number },
): { top: number } | { by: number } | null {
  if (key.altKey || key.ctrlKey || key.metaKey) return null;
  const screen = Math.max(page.clientHeight - LINE_PX, LINE_PX);
  if (key.key === 'PageDown') return { by: screen };
  if (key.key === 'PageUp') return { by: -screen };
  if (on === 'header') return null;
  if (key.key === ' ') return { by: key.shiftKey ? -screen : screen };
  if (key.key === 'ArrowDown') return { by: LINE_PX };
  if (key.key === 'ArrowUp') return { by: -LINE_PX };
  if (key.key === 'Home') return { top: 0 };
  if (key.key === 'End') return { top: page.scrollHeight };
  return null;
}

/**
 * In the app's window the keys of a page, pressed on nothing or on the header, scroll the box under it (pageKey); in a
 * browser, on «Chi sei?» and in a field nothing changes. Returns what removes it
 */
export function scrollByKeys(doc: Document = document): () => void {
  const onKey = (e: KeyboardEvent) => {
    const page = desktopOf(doc.documentElement) && !e.defaultPrevented ? doc.querySelector('#root > .scroller') : null;
    // The document or the window itself has no closest(): neither nothing nor the header
    const target = e.target as Element | null;
    const on: KeyPlace | null = target === doc.body || target === doc.documentElement ? 'nothing'
      : typeof target?.closest === 'function' && target.closest('.topbar') && !target.closest(FIELDS) ? 'header' : null;
    const move = page && on ? pageKey(e, on, page) : null;
    if (!page || !move) return;
    e.preventDefault();
    const behavior = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    if ('top' in move) page.scrollTo({ top: move.top, behavior });
    else page.scrollBy({ top: move.by, behavior });
  };
  doc.addEventListener('keydown', onKey);
  return () => doc.removeEventListener('keydown', onKey);
}

/** The header draws the window's buttons: on Windows and Linux (a Mac keeps its own) */
export function drawsButtons(desktop: Desktop | null): boolean {
  return desktop === 'windows' || desktop === 'linux';
}

/** What the buttons do, as the window commands of Tauri. Closing hides the window: the app goes on in the tray */
export type WindowAction = 'minimize' | 'toggle_maximize' | 'close';

/** The buttons' names, for screen readers and as their tooltips */
export function buttonLabel(action: WindowAction, maximized: boolean): string {
  if (action === 'minimize') return 'Riduci a icona';
  if (action === 'close') return 'Chiudi';
  return maximized ? 'Ripristina' : 'Ingrandisci';
}

type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

/** Tauri's IPC, which the app puts in its window's pages; undefined in a browser */
function invoke(): Invoke | undefined {
  return (globalThis as { __TAURI_INTERNALS__?: { invoke?: Invoke } }).__TAURI_INTERNALS__?.invoke;
}

/** Asks the app's window to minimise, maximise or restore, or close (hide) itself; refused or in a browser, nothing */
export async function windowAction(action: WindowAction): Promise<void> {
  try {
    await invoke()?.(`plugin:window|${action}`);
  } catch {
    // Nothing to tell the person: the window simply stays as it is
  }
}

/** Whether the window fills the screen now (the button then restores it); false when the app can't be asked */
export async function isMaximized(): Promise<boolean> {
  try {
    return (await invoke()?.('plugin:window|is_maximized')) === true;
  } catch {
    return false;
  }
}
