// Loaded before every test file (package.json: node --import ./test/setup.ts --test): tests never open
// the real database, profiles or keys. Each test process gets empty scratch folders, removed at exit; a
// test file may still point DATA_DIR / PRIVATE_DIR at its own before importing the app's modules.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.NODE_ENV = 'test';
const scratch = mkdtempSync(join(tmpdir(), 'job-radar-test-'));
// What a test makes in the temporary folder goes with it too (on Linux and Mac)
process.env.TMPDIR = scratch;
process.env.DATA_DIR = join(scratch, 'data');
process.env.PRIVATE_DIR = join(scratch, 'private');
// The app's own folder too: the .env the desktop app's Impostazioni write (envFile.ts) is a scratch one, never the
// repository's
process.env.JOB_RADAR_HOME = join(scratch, 'home');
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));
