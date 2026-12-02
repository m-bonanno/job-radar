import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';

// An update: the database of an old release (schema version 1, Job Radar 0.20.0) in a scratch folder, then the
// current code starts on it
const dir = mkdtempSync(resolve(tmpdir(), 'job-radar-upgrade-'));
process.env.DATA_DIR = dir;
const dbPath = resolve(dir, 'job-radar.db');
const fixture = readFileSync(new URL('./fixtures/db-v1.sql', import.meta.url), 'utf8');
const old = new DatabaseSync(dbPath);
old.exec(fixture);
old.close();

const db = await import('../src/db.ts');
const { VERSION } = await import('../src/config.ts');
const copies = () => readdirSync(resolve(dir, 'backups'));
const userVersion = (d: DatabaseSync) => (d.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;

describe('updating an old database', () => {
  it('brings a version-1 database to the latest schema, keeping its jobs and applications', () => {
    assert.equal(db.schemaVersion(), db.SCHEMA_VERSION);
    const match = db.getMatch('freehire:v1-1', 'example');
    assert.equal(match?.score, 82);
    assert.equal(match?.userState, 'applied');
    // Migration 4 ran on the old rows
    assert.match(db.getJob('freehire:v1-1')?.url ?? '', /src=api/);
    assert.equal(db.getSetting('appVersion'), VERSION);
  });

  it('copies it first, untouched, named after the version that left it', () => {
    const copy = copies().find((f) => f.startsWith('job-radar-v0.20.0-before-'));
    assert.ok(copy, `no copy before the upgrade in ${copies().join(', ')}`);
    const saved = new DatabaseSync(resolve(dir, 'backups', copy), { readOnly: true });
    assert.equal(userVersion(saved), 1);
    assert.equal((saved.prepare('SELECT url FROM jobs').get() as { url: string }).url, 'https://freehire.me/api/v1/go/v1-1?src=web');
    saved.close();
  });

  it('copies a database whose schema changes under the same version name too (a development build)', async () => {
    db.db.close();
    for (const f of readdirSync(dir)) rmSync(resolve(dir, f), { recursive: true, force: true });
    const same = new DatabaseSync(dbPath);
    same.exec(fixture.replace(`VALUES ('appVersion', '0.20.0')`, `VALUES ('appVersion', '${VERSION}')`));
    same.close();
    // The same module again, as a new start (a query string makes it a new module instance)
    const again = (await import(new URL('../src/db.ts?same-version', import.meta.url).href)) as typeof db;
    assert.equal(again.schemaVersion(), again.SCHEMA_VERSION);
    assert.deepEqual(copies(), [`job-radar-before-schema-${again.SCHEMA_VERSION}.db`]);
    again.db.close();
  });
});
