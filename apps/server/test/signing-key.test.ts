import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';

// Which job of a release signs the installers (.github/workflows/desktop.yml)
it('the installers are signed by the job that attaches them', () => {
  const [, build, attach] = readFileSync(new URL('../../../.github/workflows/desktop.yml', import.meta.url), 'utf8').split(/^  (?:build|attach):$/m);
  assert.match(build!, /npm run build:desktop/);
  assert.doesNotMatch(build!, /secrets\./);
  assert.match(attach!, /secrets\.TAURI_SIGNING_PRIVATE_KEY/);
});
