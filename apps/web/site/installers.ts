// The files of the latest release, one for each system, for the page's «Scarica»

export const REPO = 'https://github.com/m-bonanno/job-radar';

/** `gh release view --json tagName,assets`, read while the page is built (vite.site.config.ts) */
export interface Release { tagName: string; assets: { name: string; size: number; url: string }[] }
export type System = 'windows' | 'mac' | 'linux';

export const SYSTEMS: readonly { id: System; name: string; needs: string; files: readonly { end: string; label: string }[] }[] = [
  { id: 'windows', name: 'Windows', needs: 'Windows 10 o 11', files: [{ end: '-Windows.exe', label: 'Scarica per Windows' }] },
  { id: 'mac', name: 'Mac', needs: 'Apple Silicon (M1 o più recente), macOS 14 o successivo', files: [{ end: '-Mac.dmg', label: 'Scarica per Mac' }] },
  {
    id: 'linux', name: 'Linux', needs: '.deb per Ubuntu, Debian e Mint; AppImage per gli altri',
    files: [{ end: '-Linux.deb', label: 'Scarica il .deb' }, { end: '-Linux.AppImage', label: 'Scarica l\'AppImage' }],
  },
];

/** A file of the release and its size; when it isn't there (a Mac's can come later than the others), the release's page */
export function fileOf(release: Release | null, end: string): { href: string; size: string | null } {
  const file = release?.assets.find((a) => a.name.endsWith(end));
  return file ? { href: file.url, size: `${Math.round(file.size / 1e6)} MB` } : { href: `${REPO}/releases/latest`, size: null };
}

export function systemOf(userAgent: string): System | null {
  return /Windows/.test(userAgent) ? 'windows' : /Macintosh/.test(userAgent) ? 'mac' : /Linux|X11/.test(userAgent) ? 'linux' : null;
}

/** A phone or a tablet: the app is for computers. An iPad says it is a Mac, but a Mac has no touch screen */
export const phoneNow = (nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> = navigator): boolean =>
  /Android|iPhone|iPad/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
