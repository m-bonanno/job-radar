// Light or dark: from the system ("auto") or chosen in Impostazioni → Aspetto. A choice for this device (the
// phone and the computer can differ), kept in the browser; without storage it simply follows the system.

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

export function applyTheme(theme: Theme): void {
  if (theme === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

export function saveTheme(theme: Theme): void {
  applyTheme(theme);
  try {
    if (theme === 'auto') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch {
    // Not kept: it still applies until the page is reloaded
  }
}
