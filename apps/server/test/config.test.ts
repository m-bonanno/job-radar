import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';

// Where the app keeps its files (config.ts): JOB_RADAR_HOME moves them all (an installed app, #113), DATA_DIR,
// PRIVATE_DIR, MODELS_DIR and WEB_DIST one each. Each case loads config.ts afresh (a query makes a new module).

type Config = typeof import('../src/config.ts');
const load = (tag: string) => import(`../src/config.ts?${tag}`) as Promise<Config>;

const scratch = mkdtempSync(join(tmpdir(), 'job-radar-config-'));
const saved = { ...process.env };
after(() => {
  process.env = saved;
  rmSync(scratch, { recursive: true, force: true });
});

describe('where the app keeps its files', () => {
  it('JOB_RADAR_HOME holds data, private and models; the web page stays the repository\'s', async () => {
    const home = join(scratch, 'home');
    process.env = { ...saved, JOB_RADAR_HOME: home };
    for (const key of ['DATA_DIR', 'PRIVATE_DIR', 'MODELS_DIR', 'WEB_DIST']) delete process.env[key];
    const { HOME, config } = await load('home');
    assert.equal(HOME, home);
    assert.equal(config.dataDir, join(home, 'data'));
    assert.equal(config.privateDir, join(home, 'private'));
    assert.equal(config.profilesDir, join(home, 'private', 'profiles'));
    assert.equal(config.modelsDir, join(home, 'models'));
    assert.equal(config.webDist, resolve(import.meta.dirname, '../../web/dist'));
  });

  it('DATA_DIR, PRIVATE_DIR, MODELS_DIR and WEB_DIST each win over it', async () => {
    const at = (name: string) => join(scratch, name);
    process.env = {
      ...saved, JOB_RADAR_HOME: at('home'), DATA_DIR: at('d'), PRIVATE_DIR: at('p'), MODELS_DIR: at('m'), WEB_DIST: at('w'),
    };
    const { config } = await load('each');
    assert.deepEqual(
      [config.dataDir, config.privateDir, config.modelsDir, config.webDist],
      [at('d'), at('p'), at('m'), at('w')],
    );
  });

  it('without it, the repository\'s root, as always', async () => {
    process.env = { ...saved };
    delete process.env.JOB_RADAR_HOME;
    const { HOME, ROOT } = await load('root');
    assert.equal(HOME, ROOT);
    assert.equal(ROOT, resolve(import.meta.dirname, '../../..'));
  });
});

describe('a folder that can\'t be written', () => {
  it('gets the chown command in the project folder, plain words in an installed app and on Windows', async () => {
    const { folderAdvice } = await load('advice');
    const project = folderAdvice('/srv/job-radar/data', { installed: false, platform: 'linux', uid: 1000 });
    assert.match(project, /cartella \/srv\/job-radar\/data\./);
    assert.match(project, /sudo chown -R 1000:1000 data private models/);
    for (const how of [{ installed: true, platform: 'linux' }, { installed: true, platform: 'darwin' }, { installed: false, platform: 'win32' }] as const) {
      const words = folderAdvice('C:\\Users\\x\\data', { ...how, uid: 1000 });
      assert.doesNotMatch(words, /sudo|chown|terminale/);
      assert.match(words, /il permesso di scrivere in quella cartella, poi riavvia Job Radar/);
    }
  });
});
