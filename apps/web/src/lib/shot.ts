// The screenshot view of the demo (scripts/screenshots.sh). ?static=1 keeps the page from opening its live
// connection and shows the list only, without the warnings on «Stato» (the demo has no AI server); with it,
// ?open=<job id> opens that posting's details and ?theme=light|dark sets the theme without keeping it.
// Without ?static=1 the other two do nothing.
// No DOM types here: tested with the server's tests.

export interface ShotView {
  static: boolean;
  /** The job whose details are open from the start (its id, e.g. "freehire:abc") */
  open: string | null;
  theme: 'light' | 'dark' | null;
}

export function readShot(search: string): ShotView {
  const q = new URLSearchParams(search);
  if (!q.has('static')) return { static: false, open: null, theme: null };
  const theme = q.get('theme');
  return { static: true, open: q.get('open')?.trim() || null, theme: theme === 'light' || theme === 'dark' ? theme : null };
}
