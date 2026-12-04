// Which release a build is: APP_VERSION if given, else the latest release tag. Used by scripts/bundle-server.ts (the
// one-file server) and scripts/build-desktop.ts (the desktop app), which write it into what they build.
import { execFileSync } from 'node:child_process';

/** "1.2.3" from APP_VERSION (v optional) or the latest vX.Y.Z tag; null when neither says which release this is */
export function releaseVersion(root: string): string | null {
  const given = process.env.APP_VERSION?.trim();
  if (given && given !== 'dev' && given !== 'latest') return given.replace(/^v/, '');
  try {
    return execFileSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().trim().replace(/^v/, '') || null;
  } catch {
    return null;
  }
}
