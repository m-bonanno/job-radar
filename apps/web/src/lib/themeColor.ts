// The browser bar's colour (on a phone, the bar above the page). No DOM types here: tested with the server's tests.

/** The part of a <meta name="theme-color"> used here */
export interface ThemeColorMeta {
  content: string;
  dataset: Record<string, string | undefined>;
}

/**
 * index.html has one theme-color per system scheme (light, dark), each the header's colour in it. A theme
 * chosen in Impostazioni gives both its header colour; 'auto' (no colour) gives each its own back, kept in
 * data-auto the first time.
 */
export function setThemeColors(metas: Iterable<ThemeColorMeta>, color: string | undefined): void {
  for (const meta of metas) {
    meta.dataset.auto ??= meta.content;
    meta.content = color ?? meta.dataset.auto;
  }
}
