import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, utimesSync, writeFileSync, writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';

// A start of the desktop app that fails (#163): why the database couldn't be opened, the newest copy that can be put
// back, the version before an update, the line the shell reads, and the copy put back. Scratch folders only
const dataDir = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
process.env.DATA_DIR = dataDir;

const { copyDate, diskFull, failureLine, failureOf, goodCopy, openDatabase, previousVersion, restoreCopy } =
  await import('../src/db/connection.ts');
const { migrate, MIGRATIONS, SCHEMA_VERSION } = await import('../src/db/migrations.ts');

/** An error as node:sqlite throws it, with SQLite's (extended) result code */
const sqlite = (errcode: number) => Object.assign(new Error('sqlite'), { code: 'ERR_SQLITE_ERROR', errcode });
const migration = (cause: unknown) => Object.assign(new Error('Database migration 9 failed', { cause }), { name: 'MigrationError' });

/** A folder with a database in it, and the copies folder beside it */
function folder() {
  const dir = mkdtempSync(resolve(dataDir, 'case-'));
  const copies = resolve(dir, 'backups');
  mkdirSync(copies);
  return { dir, copies, db: resolve(dir, 'job-radar.db') };
}

/** A real database with one row to tell it by, at `path`, last changed `at` */
function database(path: string, mark: string, at = new Date()) {
  const d = new DatabaseSync(path);
  d.exec(`CREATE TABLE marks (mark TEXT); INSERT INTO marks VALUES ('${mark}')`);
  d.close();
  utimesSync(path, at, at);
}
const markOf = (path: string) => {
  const d = new DatabaseSync(path, { readOnly: true });
  try {
    return (d.prepare('SELECT mark FROM marks').get() as { mark: string }).mark;
  } finally {
    d.close();
  }
};

describe('why a start failed', () => {
  it('tells a damaged file, a full or locked-out folder and a failed step of the schema apart', () => {
    assert.equal(failureOf(sqlite(11)), 'damaged');
    assert.equal(failureOf(sqlite(26)), 'damaged');
    assert.equal(failureOf(sqlite(13)), 'disk');
    assert.equal(failureOf(sqlite(778)), 'disk', 'SQLITE_IOERR_WRITE');
    assert.equal(failureOf(sqlite(14)), 'disk');
    assert.equal(failureOf(Object.assign(new Error('no space'), { code: 'ENOSPC' })), 'disk');
    assert.equal(failureOf(migration(new Error('no such column'))), 'migration');
    // A damaged file that shows in a step is still a damaged file: putting a copy back helps, a version before doesn't
    assert.equal(failureOf(migration(sqlite(11))), 'damaged');
    assert.equal(failureOf(new Error('anything else')), null);
    assert.equal(failureOf('not an error'), null);
  });

  it('tells a full disk, which passes by itself, from one that fails or can\'t be written', () => {
    for (const full of [sqlite(13), Object.assign(new Error('no space'), { code: 'ENOSPC' }), migration(sqlite(13))]) assert.ok(diskFull(full));
    for (const other of [sqlite(778), sqlite(8), sqlite(14), Object.assign(new Error('read-only'), { code: 'EROFS' }), new Error('else'), 'full']) {
      assert.ok(!diskFull(other), String(other));
    }
  });

  it('finds a damaged file as openDatabase meets it', () => {
    const { db } = folder();
    writeFileSync(db, 'this is not a database, but long enough to look like a file someone broke'.repeat(20));
    assert.throws(() => openDatabase(db), (err) => failureOf(err) === 'damaged');
  });

  it('finds a disk that fills up during a step of the schema, which SQLite undoes by itself', () => {
    const d = new DatabaseSync(':memory:');
    d.exec(`PRAGMA user_version = ${SCHEMA_VERSION}; PRAGMA max_page_count = 5`); // then «database or disk is full»
    MIGRATIONS.push({ version: SCHEMA_VERSION + 1, name: 'big', up: (db) => db.exec('CREATE TABLE big (v); INSERT INTO big VALUES (zeroblob(100000))') });
    try {
      assert.throws(() => migrate(d, () => {}), (err) => failureOf(err) === 'disk');
    } finally {
      MIGRATIONS.pop();
      d.close();
    }
  });
});

describe('the copy to put back', () => {
  it('is the newest copy SQLite reads whole, with when it was made', () => {
    const { copies } = folder();
    database(resolve(copies, 'job-radar-2026-12-03.db'), 'old', new Date(2026, 11, 3, 3, 0));
    database(resolve(copies, 'job-radar-2026-12-04.db'), 'good', new Date(2026, 11, 4, 18, 40));
    writeFileSync(resolve(copies, 'job-radar-2026-12-05.db'), 'damaged too'.repeat(100));
    utimesSync(resolve(copies, 'job-radar-2026-12-05.db'), new Date(2026, 11, 5), new Date(2026, 11, 5));
    writeFileSync(resolve(copies, 'notes.txt'), 'not a copy');
    const copy = goodCopy(copies);
    assert.equal(copy?.file, 'job-radar-2026-12-04.db');
    assert.equal(copy?.at.getTime(), new Date(2026, 11, 4, 18, 40).getTime());
    assert.equal(copyDate(new Date(2026, 11, 4, 18, 40)), '4 dicembre 2026 alle ore 18:40');
  });

  it('is none when there are no copies, or none that reads', () => {
    assert.equal(goodCopy(resolve(dataDir, 'missing')), null);
    const { copies } = folder();
    writeFileSync(resolve(copies, 'job-radar-2026-12-05.db'), 'damaged'.repeat(100));
    assert.equal(goodCopy(copies), null);
  });

  it('goes back in place of the database, which is kept beside it with its WAL', () => {
    const { db, copies, dir } = folder();
    database(db, 'damaged');
    writeFileSync(`${db}-wal`, 'the damaged file\'s own changes');
    database(resolve(copies, 'job-radar-v0.26.1-before-v0.27.0.db'), 'before the update');
    const kept = restoreCopy('job-radar-v0.26.1-before-v0.27.0.db', db, copies, new Date('2026-12-05T10:20:30Z'));
    assert.equal(kept, 'job-radar-damaged-20261205102030.db');
    assert.equal(markOf(db), 'before the update');
    assert.equal(markOf(resolve(dir, kept)), 'damaged');
    assert.equal(readFileSync(resolve(dir, `${kept}-wal`), 'utf8'), 'the damaged file\'s own changes');
    assert.equal(existsSync(`${db}-wal`), false, 'the WAL of the damaged file is not applied to the copy');
    // The copy stays where it was, for another try
    assert.equal(existsSync(resolve(copies, 'job-radar-v0.26.1-before-v0.27.0.db')), true);
    // and the database opens and comes to this version's schema
    openDatabase(db).close();
  });

  it('is only a copy of the database in its folder, by name', () => {
    const { db, copies } = folder();
    database(db, 'kept');
    for (const name of ['../job-radar.db', 'notes.db', 'job-radar-2026-12-04.db.txt', 'job-radar-2026-12-09.db']) {
      assert.throws(() => restoreCopy(name, db, copies), name);
    }
    assert.equal(markOf(db), 'kept');
  });
});

describe('the line the shell reads', () => {
  it('names the copy to put back and when it was made, or no copy', () => {
    const { copies } = folder();
    assert.equal(failureLine('damaged', copies), '@job-radar-shell failed damaged\n');
    database(resolve(copies, 'job-radar-2026-12-04.db'), 'good', new Date(2026, 11, 4, 18, 40));
    assert.equal(failureLine('damaged', copies), '@job-radar-shell failed damaged job-radar-2026-12-04.db 4 dicembre 2026 alle ore 18:40\n');
  });

  it('names the version before a failed update, when its copy says it', () => {
    const files = ['job-radar-2026-12-04.db', 'job-radar-v0.26.0-before-v0.26.1.db', 'job-radar-v0.26.1-before-v0.27.0.db'];
    assert.equal(previousVersion(files, '0.27.0'), '0.26.1');
    assert.equal(previousVersion(files, '0.28.0'), null);
    assert.equal(previousVersion(['job-radar-before-schema-5.db'], 'dev'), null);
    const { copies } = folder();
    assert.equal(failureLine('migration', copies), '@job-radar-shell failed migration\n');
  });

  it('says a full or locked-out folder, and nothing for another failure', () => {
    assert.equal(failureLine('disk'), '@job-radar-shell failed disk\n');
    assert.equal(failureLine(null), null);
  });
});

describe('a start of the desktop app', () => {
  /** The database module run alone, as the server's start runs it, on a scratch folder */
  const start = (dir: string, more: Record<string, string> = {}) => spawnSync(process.execPath, [
    '--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../src/db/connection.ts', import.meta.url)),
  ], {
    // Every folder a scratch one, and no .env read (NODE_ENV=test)
    env: { ...process.env, NODE_ENV: 'test', JOB_RADAR_HOME: dir, DATA_DIR: dir, PRIVATE_DIR: resolve(dir, 'private'), JOB_RADAR_PACKAGE: 'desktop', ...more },
    encoding: 'utf8',
  });

  it('tells the shell why the database could not be opened, then stops; with the copy chosen, it opens', () => {
    const { dir, copies, db } = folder();
    writeFileSync(db, 'this is not a database, but long enough to look like a file someone broke'.repeat(20));
    database(resolve(copies, 'job-radar-2026-12-04.db'), 'good', new Date(2026, 11, 4, 18, 40));
    const failed = start(dir);
    assert.notEqual(failed.status, 0);
    assert.equal(failed.stdout, '@job-radar-shell failed damaged job-radar-2026-12-04.db 4 dicembre 2026 alle ore 18:40\n');

    const restored = start(dir, { JOB_RADAR_RESTORE: 'job-radar-2026-12-04.db' });
    assert.equal(restored.status, 0, restored.stderr);
    assert.match(restored.stdout, /^\[backup\] put back job-radar-2026-12-04\.db; the file it replaced is kept as data\/job-radar-damaged-\d{14}\.db\n$/);
    assert.equal(markOf(db), 'good');
    assert.equal(readdirSync(dir).filter((f) => f.startsWith('job-radar-damaged-')).length, 1);
  });

  it('offers the last good copy, not the one that just failed on the damaged file, nor an empty one', () => {
    const { dir, copies, db } = folder();
    openDatabase(db).close();
    const d = new DatabaseSync(db);
    const { rootpage } = d.prepare(`SELECT rootpage FROM sqlite_schema WHERE name = 'settings'`).get() as { rootpage: number };
    const { page_size: size } = d.prepare('PRAGMA page_size').get() as { page_size: number };
    d.close();
    const file = openSync(db, 'r+');
    writeSync(file, Buffer.alloc(size), 0, size, (rootpage - 1) * size);
    closeSync(file);
    database(resolve(copies, 'job-radar-2026-12-04.db'), 'good', new Date(2026, 11, 4, 18, 40));
    // As a failed copy was left by older releases
    writeFileSync(resolve(copies, 'job-radar-2026-12-05.db'), '');

    const failed = start(dir, { APP_VERSION: '99.0.0' });
    assert.match(failed.stderr, /\[backup\] before upgrade: database disk image is malformed/);
    assert.equal(failed.stdout, '@job-radar-shell failed damaged job-radar-2026-12-04.db 4 dicembre 2026 alle ore 18:40\n');
    assert.deepEqual(readdirSync(copies).sort(), ['job-radar-2026-12-04.db', 'job-radar-2026-12-05.db'], 'the failed copy leaves nothing');
  });

  it('stops and leaves the database as it was when the copy chosen can\'t be put back', { skip: process.getuid?.() === 0 }, () => {
    const { dir, copies, db } = folder();
    writeFileSync(db, 'damaged'.repeat(100));
    database(resolve(copies, 'job-radar-2026-12-04.db'), 'good');
    chmodSync(resolve(copies, 'job-radar-2026-12-04.db'), 0); // as with a full disk, the copying fails
    const failed = start(dir, { JOB_RADAR_RESTORE: 'job-radar-2026-12-04.db' });
    assert.notEqual(failed.status, 0, 'not started on a new, empty database');
    assert.equal(failed.stdout, '@job-radar-shell failed disk\n');
    assert.deepEqual(readdirSync(dir).filter((f) => f.startsWith('job-radar')), ['job-radar.db']);
    assert.equal(readFileSync(db, 'utf8'), 'damaged'.repeat(100));
  });

  it('says nothing to a shell outside the desktop app', () => {
    const { dir, db } = folder();
    writeFileSync(db, 'not a database'.repeat(100));
    const failed = start(dir, { JOB_RADAR_PACKAGE: 'docker' });
    assert.notEqual(failed.status, 0);
    assert.doesNotMatch(failed.stdout, /@job-radar-shell/);
  });
});
