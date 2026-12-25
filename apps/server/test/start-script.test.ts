import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, type TestContext } from 'node:test';

/** A scratch folder with scripts/start.sh, this .env, and stand-ins for Docker and ss that do nothing */
function scratch(t: TestContext, settings: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'job-radar-start-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const d of ['scripts', 'bin']) mkdirSync(join(dir, d));
  copyFileSync(new URL('../../../scripts/start.sh', import.meta.url), join(dir, 'scripts', 'start.sh'));
  for (const program of ['docker', 'ss']) writeFileSync(join(dir, 'bin', program), '#!/bin/sh\n', { mode: 0o755 });
  writeFileSync(join(dir, '.env'), settings);
  return dir;
}
const start = (dir: string, env = {}) => spawnSync('sh', [join(dir, 'scripts', 'start.sh')], {
  env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, ...env }, encoding: 'utf8', timeout: 10_000,
});
/** The script is not for Windows, nor for root */
const notHere = process.platform === 'win32' || process.getuid?.() === 0;
const settings = 'TELEGRAM_BOT_TOKEN=inventato\nUID=1\nGID=1\nLLM_API_KEY=inventata\nLLM_PROFILE=llm\n';

// /dev/full: a full disk (Linux only). BusyBox's grep (Alpine Linux) doesn't say that it couldn't write
for (const grep of ['this computer\'s', 'BusyBox\'s']) {
  it(`start.sh stops and leaves .env as it was when the disk is full, with ${grep} grep`, { skip: notHere || !existsSync('/dev/full') }, (t) => {
    const dir = scratch(t, settings);
    if (grep === 'BusyBox\'s') {
      writeFileSync(join(dir, 'bin', 'grep'), `#!/bin/sh\nPATH='${process.env.PATH}' grep "$@" 2>/dev/null || [ $? = 2 ]\n`, { mode: 0o755 });
    }
    symlinkSync('/dev/full', join(dir, '.env.tmp'));
    const run = start(dir, { PROFILE: 'llm-cpu' });
    assert.equal(run.status, 2, run.stderr);
    assert.match(run.stderr, /forse il disco è pieno/);
    assert.equal(readFileSync(join(dir, '.env'), 'utf8'), settings);
  });
}

it('start.sh reads a setting as Docker Compose does, without its quotes or the comment after it', { skip: notHere }, (t) => {
  const dir = scratch(t, `${settings}LLM_PROFILE=none # l'AI è altrove\nPORT= '5000' # l'altra è occupata\nJOB_RADAR_DATA="dati #1" # il disco grande\n`);
  const run = start(dir);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /apri http:\/\/127\.0\.0\.1:5000 /);
  assert.ok(existsSync(join(dir, 'dati #1')));
});
