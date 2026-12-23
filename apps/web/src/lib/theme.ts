// How the page looks on this device: one of eight themes (styles/themes/), light or dark, or as the system is ("auto").
// Chosen in Impostazioni → Aspetto or in the account menu and kept in the browser, so the phone and the computer can
// differ; without storage it is the first theme, as the system is.

/** The themes by the name of their stylesheet, in the order they are offered */
export const THEMES = {
  corallo: 'Corallo',
  cartelline: 'Cartelline',
  stazione: 'Stazione',
  giornale: 'Giornale',
  radar: 'Radar',
  tonale: 'Tonale',
  espressivo: 'Espressivo',
  classico: 'Classico',
} as const;
export type Theme = keyof typeof THEMES;
export const MODES = { auto: 'Automatico', light: 'Chiaro', dark: 'Scuro' } as const;
export type Mode = keyof typeof MODES;
export interface Look {
  theme: Theme;
  mode: Mode;
}

// Light or dark was kept as "theme" before there were themes: who chose it finds it again
const THEME_KEY = 'job-radar:look';
const MODE_KEY = 'job-radar:theme';

export function readLook(): Look {
  let theme: string | null = null;
  let mode: string | null = null;
  try {
    theme = localStorage.getItem(THEME_KEY);
    mode = localStorage.getItem(MODE_KEY);
  } catch {
    // Nothing kept: the first theme, as the system is
  }
  return {
    theme: theme !== null && Object.hasOwn(THEMES, theme) ? theme as Theme : 'corallo',
    mode: mode === 'light' || mode === 'dark' ? mode : 'auto',
  };
}

/** The one the page reads (data-mode on <html>): ViraUI's components don't know «auto», so it is the system's now */
export const modeOf = (mode: Mode, systemDark: boolean): 'light' | 'dark' =>
  mode === 'auto' ? (systemDark ? 'dark' : 'light') : mode;

// The look on the page now: while it is «auto», it follows the system's changes
let applied: Look | undefined;
const watching = new Set<() => void>();

/** The look on the page, and being told when it changes: the page and the account menu can both show the choice */
export const lookNow = (): Look => applied ?? readLook();
export function onLook(tell: () => void): () => void {
  watching.add(tell);
  return () => watching.delete(tell);
}

export function applyLook(look: Look): void {
  const root = document.documentElement;
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const show = () => {
    root.dataset.theme = applied!.theme;
    root.dataset.mode = modeOf(applied!.mode, system.matches);
    // The bar of a phone's browser takes the header's colour
    const color = getComputedStyle(root).getPropertyValue('--header-bg');
    for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) meta.content = color;
  };
  if (applied === undefined) {
    system.addEventListener('change', show);
    // Chosen in another tab
    window.addEventListener('storage', (e) => {
      if (e.key === THEME_KEY || e.key === MODE_KEY) applyLook(readLook());
    });
  }
  applied = look;
  show();
  for (const tell of watching) tell();
}

/** A new theme, or light or dark: the other stays as it is on the page */
export function saveLook(part: Partial<Look>): void {
  const look = { ...lookNow(), ...part };
  applyLook(look);
  try {
    localStorage.setItem(THEME_KEY, look.theme);
    if (look.mode === 'auto') localStorage.removeItem(MODE_KEY);
    else localStorage.setItem(MODE_KEY, look.mode);
  } catch {
    // Not kept: it still applies until the page is reloaded
  }
}

/** The page's fonts, there before the first words are drawn: arriving later they change their width. Half a second at most */
export const fontReady = (): Promise<unknown> => {
  const root = getComputedStyle(document.documentElement);
  return Promise.race([
    Promise.all([`16px ${root.fontFamily}`, `700 16px ${root.getPropertyValue('--font-family-heading')}`].map((font) => document.fonts.load(font)))
      .catch(() => undefined),
    new Promise((done) => setTimeout(done, 500)),
  ]);
};
