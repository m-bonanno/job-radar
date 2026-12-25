import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
// @ts-expect-error: a plain JavaScript script, without types
import { findProblems, personalTerms } from '../../../scripts/check-safety.mjs';

const check = (files: { path: string; text: string | null }[], personal: string[] = []) => findProblems(files, personal) as string[];

describe('safety check before a commit', () => {
  it('refuses private folders, .env files, databases and models', () => {
    for (const path of ['private/profiles/x.json', 'data/job-radar.db', '.env', 'apps/server/.env.local', 'x.sqlite', 'models/m.gguf']) {
      assert.ok(check([{ path, text: '' }]).length >= 1, path);
    }
    assert.deepEqual(check([{ path: '.env.example', text: 'TELEGRAM_BOT_TOKEN=\n# comment' }]), []);
  });

  it('refuses keys and tokens in the text', () => {
    assert.equal(check([{ path: 'a.ts', text: `const t = '123456789:${'A'.repeat(35)}'` }]).length, 1);
    assert.equal(check([{ path: 'a.md', text: '-----BEGIN OPENSSH PRIVATE KEY-----' }]).length, 1);
    assert.equal(check([{ path: 'x.env.sample', text: 'BRAVE_API_KEY=abcdef123456' }]).length, 1);
    assert.deepEqual(check([{ path: 'a.ts', text: 'const port = 4317;' }]), []);
  });

  it("refuses a profile's personal data, as a whole word, except the owner's name in the licence", () => {
    const personal = ['Maria Rossi', 'Rossi', 'Via Garibaldi'];
    assert.equal(check([{ path: 'test/x.ts', text: 'name: "Maria Rossi"' }], personal).length, 1);
    assert.equal(check([{ path: 'README.md', text: 'abito in via garibaldi 3' }], personal).length, 1);
    assert.deepEqual(check([{ path: 'a.ts', text: 'const rossiccio = 1' }], personal), []);
    assert.deepEqual(check([{ path: 'LICENSE', text: 'Copyright Maria Rossi' }], personal), []);
  });

  it('knows the profiles in the database and the files kept after an import or a deletion (invented ones here)', () => {
    const root = mkdtempSync(join(tmpdir(), 'job-radar-safety-'));
    mkdirSync(join(root, 'data'));
    const db = new DatabaseSync(join(root, 'data', 'job-radar.db'));
    db.exec('CREATE TABLE profiles (id TEXT PRIMARY KEY, data TEXT NOT NULL)');
    db.prepare('INSERT INTO profiles VALUES (?, ?)').run('a1b2c3d4e5f6', JSON.stringify({ name: 'Maria Rossi', home: { address: 'Via Garibaldi 3, Rho' } }));
    db.close();
    mkdirSync(join(root, 'private', '.imported', 'profiles-2026-12-03T10-00-00-000Z', 'profiles'), { recursive: true });
    writeFileSync(join(root, 'private', '.imported', 'profiles-2026-12-03T10-00-00-000Z', 'profiles', 'luca.json'), JSON.stringify({ name: 'Luca Bianchi' }));
    const terms = personalTerms(root) as string[];
    for (const t of ['Maria Rossi', 'Via Garibaldi 3', 'Via Garibaldi', 'Luca Bianchi', 'Bianchi']) assert.ok(terms.includes(t), t);
    assert.deepEqual(personalTerms(mkdtempSync(join(tmpdir(), 'job-radar-safety-'))), []);
  });

  it('reads names with accents too, staged and tracked', () => {
    const root = mkdtempSync(join(tmpdir(), 'job-radar-safety-'));
    try {
      execFileSync('git', ['init', '-q', root]);
      writeFileSync(join(root, 'copia di novità.db'), '');
      writeFileSync(join(root, 'perché.md'), `123456789:${'A'.repeat(35)}`);
      execFileSync('git', ['add', '.'], { cwd: root });
      for (const which of ['--staged', '--all']) {
        const { status, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL('../../../scripts/check-safety.mjs', import.meta.url)), which], { cwd: root, encoding: 'utf8' });
        assert.equal(status, 1, which);
        assert.match(stderr, /copia di novità\.db: a database[^]*perché\.md: looks like it holds a Telegram bot token/);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
