// Light or dark: from the system ("auto") or chosen in Impostazioni → Aspetto. A choice for this device (the
// phone and the computer can differ), kept in the browser; without storage it simply follows the system.

import { setThemeColors } from './themeColor.ts';

export type Theme = 'auto' | 'light' | 'dark';
const KEY = 'job-radar:theme';

export function readTheme(): Theme {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

/** --header-bg as the browser resolves it for the theme now on the page (the token is a light-dark() pair) */
function headerColor(): string {
  const probe = document.createElement('span');
  probe.hidden = true;
  probe.style.color = 'var(--header-bg)';
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

/** The one ViraUI's components read (data-mode on <html>): they don't know «auto», so it is the system's now */
export const modeOf = (theme: Theme, systemDark: boolean): 'light' | 'dark' =>
  theme === 'auto' ? (systemDark ? 'dark' : 'light') : theme;

// The theme on the page now: while it is «auto», data-mode follows the system's changes
let applied: Theme | undefined;

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const setMode = () => {
    root.dataset.mode = modeOf(applied ?? 'auto', system.matches);
  };
  if (applied === undefined) system.addEventListener('change', setMode);
  applied = theme;
  setMode();
  if (theme === 'auto') delete root.dataset.theme;
  else root.dataset.theme = theme;
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  setThemeColors(metas, theme === 'auto' ? undefined : headerColor());
}

/** The page's font, there before the first words are drawn: arriving later it changes their width. Half a second at most */
export const fontReady = (): Promise<unknown> => Promise.race([
  document.fonts.load(`16px ${getComputedStyle(document.documentElement).fontFamily}`).catch(() => undefined),
  new Promise((done) => setTimeout(done, 500)),
]);

export function saveTheme(theme: Theme): void {
  applyTheme(theme);
  try {
    if (theme === 'auto') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch {
    // Not kept: it still applies until the page is reloaded
  }
}
