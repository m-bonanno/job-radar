import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { emptyCareer } from '../../../shared/career.ts';

// Scratch data and private folders (DATA_DIR, PRIVATE_DIR): never the real ones
const dataDir = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
const privateDir = mkdtempSync(resolve(tmpdir(), 'job-radar-test-private-'));
process.env.DATA_DIR = dataDir;
process.env.PRIVATE_DIR = privateDir;

const db = await import('../src/db.ts');
const profiles = await import('../src/profiles.ts');
const { backupProfiles, forgetInBackups } = await import('../src/backups.ts');

// Two invented profiles from the example, each with an uploaded CV
const example = JSON.parse(readFileSync(new URL('../../../examples/profile.example.json', import.meta.url), 'utf8')) as Record<string, unknown>;
for (const [id, name] of [['anna', 'Anna'], ['bruno', 'Bruno']] as const) {
  mkdirSync(resolve(privateDir, 'cv', id), { recursive: true });
  writeFileSync(resolve(privateDir, 'cv', id, 'cv.pdf'), `%PDF-1.4 CV di ${name}`);
  const profile = profiles.validateProfile({ ...example, id, name, cvFiles: [`cv/${id}/cv.pdf`] }, id);
  assert.ok(typeof profile !== 'string', String(profile));
  profiles.saveProfile(profile);
}

const backups = resolve(dataDir, 'backups');
const DAY = 86_400_000;
const has = (path: string, text: string) => readFileSync(path).includes(Buffer.from(text));

describe('profile copies', () => {
  it('copies the profiles\' CVs once a day, laid out as in private/, readable by this user only (the profiles are in the database copies)', () => {
    const copy = backupProfiles('2026-12-01');
    assert.equal(copy, resolve(backups, 'profiles-2026-12-01'));
    assert.equal(statSync(copy).mode & 0o777, 0o700);
    assert.deepEqual(readdirSync(copy), ['cv']);
    assert.ok(has(resolve(copy, 'cv', 'anna', 'cv.pdf'), 'CV di Anna'));
    assert.equal(backupProfiles('2026-12-01'), undefined);
  });

  it('keeps the last 7 days', () => {
    for (let d = 2; d <= 9; d++) backupProfiles(`2026-12-0${d}`);
    const copies = readdirSync(backups).filter((f) => f.startsWith('profiles-')).sort();
    assert.deepEqual(copies, ['03', '04', '05', '06', '07', '08', '09'].map((d) => `profiles-2026-12-${d}`));
  });
});

describe('deleting a profile', () => {
  const job = db.upsertJob({
    source: 'freehire', sourceId: 'del-1', title: 'Segretario/a', company: 'Rossi srl', location: 'Rho (MI)', url: 'https://example.com/del-1',
  }).row;
  for (const id of ['anna', 'bruno']) {
    db.createMatch(job.id, id, 'segretario/a', null);
    db.db.prepare('UPDATE matches SET app_notes = ? WHERE job_id = ? AND profile_id = ?').run(`Nota riservata di ${id}`, job.id, id);
    db.setSetting(`notifyEnabledAt:${id}`, '2026-12-01T00:00:00Z');
    db.setSetting(`ai-spend:${id}`, '2026-12:100');
    db.setSetting(`ai-balance:…${id}`, '2026-12-01T00:00:00Z');
    db.saveProfileAi(id, 'deepseek', 'deepseek-flash', { sealed: 'x', hint: `…${id}` });
    for (const about of [`ai-limit:${id}`, `ai-balance:…${id}`]) {
      db.addNotification({ profileId: null, kind: 'problem', key: `problem:${about}`, text: `Su ${id}`, target: about, at: '2026-12-01T00:00:00Z' });
    }
    db.savePhoto(id, Buffer.from(`Foto di ${id}`));
    db.saveCareer(id, { ...emptyCareer(), pay: [{ id: 'pay-1', jobId: 'exp-1', jobName: `Paga di ${id}`, from: '2021-03', gross: 22_000, net: null, hours: 40 }] });
  }
  db.setSetting('poll:sent:adzuna', '["anna: segretario/a a Rho"]');
  const copyPath = db.backupDb('job-radar-2026-12-09.db');
  const copyTime = statSync(copyPath).mtimeMs;

  it('moves its JSON and uploaded CVs to private/.deleted, the other profile stays', () => {
    const kept = profiles.deleteProfile(profiles.getProfile('anna')!, new Date('2026-12-09T10:00:00Z'));
    assert.equal(kept, resolve(privateDir, '.deleted', 'anna-2026-12-09T10-00-00-000Z'));
    assert.equal(JSON.parse(readFileSync(resolve(kept, 'profiles', 'anna.json'), 'utf8')).name, 'Anna');
    assert.equal(db.profileRow('anna'), undefined);
    assert.ok(has(resolve(kept, 'cv', 'anna', 'cv.pdf'), 'CV di Anna'));
    assert.equal(existsSync(resolve(privateDir, 'cv', 'anna')), false);
    assert.deepEqual(profiles.listProfiles().map((p) => p.id), ['bruno']);
  });

  it('removes its matches and settings, and rewrites the database so the text is gone from the file', () => {
    const files = ['job-radar.db', 'job-radar.db-wal'].map((f) => resolve(dataDir, f)).filter((p) => existsSync(p));
    assert.ok(files.some((p) => has(p, 'Nota riservata di anna')));
    db.deleteProfileData('anna');
    assert.equal(db.getMatch(job.id, 'anna'), undefined);
    assert.ok(db.getMatch(job.id, 'bruno'));
    assert.equal(db.getSetting('notifyEnabledAt:anna'), undefined);
    const left = (db.db.prepare("SELECT key FROM settings WHERE key LIKE 'ai-%' OR key LIKE 'poll:sent:%' ORDER BY key").all() as { key: string }[]).map((r) => r.key);
    assert.deepEqual(left, ['ai-balance:…bruno', 'ai-spend:bruno']);
    assert.deepEqual([...db.openProblems().keys()].sort(), ['ai-balance:…bruno', 'ai-limit:bruno']);
    assert.equal(db.photoOf('anna'), null);
    assert.ok(db.photoOf('bruno'));
    assert.deepEqual([db.careerOf('anna').pay.length, db.careerOf('bruno').pay.length], [0, 1]);
    for (const f of ['job-radar.db', 'job-radar.db-wal']) {
      const path = resolve(dataDir, f);
      if (existsSync(path)) for (const text of ['Nota riservata di anna', 'Foto di anna', 'Paga di anna']) assert.equal(has(path, text), false, `${f}: ${text}`);
    }
  });

  it('removes it from every copy in data/backups, keeping the others and the copies\' dates', () => {
    for (const text of ['Nota riservata di anna', 'Foto di anna', 'Paga di anna']) assert.ok(has(copyPath, text), text);
    // A profile copy the app was writing when it stopped, and one from before the profiles moved to the database
    mkdirSync(resolve(backups, 'profiles.tmp', 'profiles'), { recursive: true });
    mkdirSync(resolve(backups, 'profiles-2026-12-03', 'profiles'), { recursive: true });
    for (const id of ['anna', 'bruno']) writeFileSync(resolve(backups, 'profiles-2026-12-03', 'profiles', `${id}.json`), '{}');
    assert.deepEqual(forgetInBackups('anna'), { cleaned: 1, removed: 0 });
    for (const text of ['Nota riservata di anna', 'Foto di anna', 'Paga di anna']) assert.equal(has(copyPath, text), false, text);
    assert.equal(existsSync(resolve(backups, 'profiles.tmp')), false);
    const copy = new DatabaseSync(copyPath, { readOnly: true });
    const rows = copy.prepare('SELECT profile_id FROM matches').all() as { profile_id: string }[];
    assert.deepEqual(rows.map((r) => r.profile_id), ['bruno']);
    assert.equal(copy.prepare(`SELECT COUNT(*) AS n FROM settings WHERE key LIKE '%:anna'`).get()?.n, 0);
    assert.deepEqual(copy.prepare('SELECT id FROM profiles').all().map((r) => r.id), ['bruno']);
    copy.close();
    assert.ok(Math.abs(statSync(copyPath).mtimeMs - copyTime) < 1);
    assert.deepEqual(readdirSync(resolve(backups, 'profiles-2026-12-03', 'profiles')), ['bruno.json']);
    for (const day of ['03', '09']) assert.deepEqual(readdirSync(resolve(backups, `profiles-2026-12-${day}`, 'cv')), ['bruno']);
  });

  it('deletes a database copy that can\'t be cleaned', () => {
    const broken = resolve(backups, 'job-radar-2026-12-08.db');
    writeFileSync(broken, 'not a database');
    assert.deepEqual(forgetInBackups('anna'), { cleaned: 1, removed: 1 });
    assert.equal(existsSync(broken), false);
  });

  it('keeps a deleted profile 30 days, then removes it for good', () => {
    const at = Date.parse('2026-12-09T10:00:00Z');
    assert.equal(profiles.purgeDeletedProfiles(at + 29 * DAY), 0);
    assert.ok(existsSync(resolve(privateDir, '.deleted', 'anna-2026-12-09T10-00-00-000Z')));
    assert.equal(profiles.purgeDeletedProfiles(at + 30 * DAY), 1);
    assert.deepEqual(readdirSync(resolve(privateDir, '.deleted')), []);
  });
});
