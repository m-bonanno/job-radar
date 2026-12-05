import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

// Rules of the Italian wording that a search can check: the source files are read as text, nothing is imported

const ROOT = new URL('../../..', import.meta.url).pathname;
const DIRS = ['apps/web/src', 'apps/server/src', 'shared'];

function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.tsx?$/.test(e.name) ? [path] : [];
  });
}

describe('the wording', () => {
  it('asks about the action, never «Sicuro?» (it reads as masculine)', () => {
    const files = DIRS.flatMap(sources);
    assert.ok(files.length > 100, 'the sources were found');
    const found = files.flatMap((file) =>
      readFileSync(join(ROOT, file), 'utf8').split('\n')
        .map((line, i) => (/\bSicur[oa]\s*\?/.test(line) ? `${file}:${i + 1}` : ''))
        .filter(Boolean));
    assert.deepEqual(found, []);
  });
});
