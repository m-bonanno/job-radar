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
