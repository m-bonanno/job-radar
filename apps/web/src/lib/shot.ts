// The screenshot view of the demo (scripts/screenshots.sh). ?static=1 keeps the page from opening its live
// connection and shows the list only, without the warnings on «Stato» (the demo has no AI server); with it,
// ?theme=light|dark sets the theme without keeping it, which does nothing without.
// No DOM here: tested in Node (apps/web/test).

export interface ShotView {
  static: boolean;
  theme: 'light' | 'dark' | null;
}

export function readShot(search: string): ShotView {
  const q = new URLSearchParams(search);
  if (!q.has('static')) return { static: false, theme: null };
  const theme = q.get('theme');
  return { static: true, theme: theme === 'light' || theme === 'dark' ? theme : null };
}
