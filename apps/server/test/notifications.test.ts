import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { postingsText, unreadBadge } from '../../../shared/notifications.ts';
import type { Profile } from '../../../shared/types.ts';

// The bell in the header (#262): who sees which row, how «annunci nuovi» grows, follow-ups, problems and the clean-up.
// The database on a scratch folder (DATA_DIR): never the real one
process.env.DATA_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
const db = await import('../src/db.ts');
const { noteFollowUps, notePosting, noteProblems } = await import('../src/notifications.ts');

const example = JSON.parse(readFileSync(new URL('../../../examples/profile.example.json', import.meta.url), 'utf8')) as Profile;
const profileOf = (id: string, notify: Partial<Profile['notify']> = {}): Profile => {
  const p = { ...example, id, name: id, notify: { ...example.notify, telegram: false, minScore: 80, ...notify } };
  db.writeProfileRow(id, JSON.stringify(p));
  return p;
};
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const DAY = 86_400_000;
let serial = 0;

/** A scored posting for the profile, first seen now; returns its job id */
function seed(profile: string, score: number, more: { state?: string; appliedDaysAgo?: number } = {}): string {
  const job = db.upsertJob({
    source: 'freehire', sourceId: `bell-${++serial}`, title: 'Segretario/a', company: 'Atlas', location: 'Borgonuovo (XX)',
    url: `https://example.com/${serial}`,
  }).row;
  db.createMatch(job.id, profile, 'q', null);
  db.db.prepare(`UPDATE matches SET status = 'scored', score = ?, trust = 70, user_state = ?, applied_at = ?, app_stage = ?
                 WHERE job_id = ? AND profile_id = ?`).run(
    score, more.state ?? 'new', more.appliedDaysAgo === undefined ? null : ago(more.appliedDaysAgo * DAY),
    more.appliedDaysAgo === undefined ? null : 'sent', job.id, profile,
  );
  return job.id;
}

describe('the bell: who sees which row', () => {
  profileOf('ana');
  profileOf('bea');
  const at = new Date().toISOString();
  db.addNotification({ profileId: 'ana', kind: 'postings', key: 'k1', text: 'per Ana', at });
  db.addNotification({ profileId: 'bea', kind: 'follow-up', key: 'k2', text: 'per Bea', target: 'job-1', at });
  db.addNotification({ profileId: null, kind: 'update', key: 'k3', text: 'per chi gestisce', at });

  it('shows each person their profiles\' rows, and the rows of none to whoever manages Job Radar', () => {
    const texts = (a: Parameters<typeof db.listNotifications>[0]) => db.listNotifications(a).items.map((n) => n.text).sort();
    assert.deepEqual(texts({ profiles: ['ana'], manage: false }), ['per Ana']);
    assert.deepEqual(texts({ profiles: [], manage: true }), ['per chi gestisce']);
    assert.deepEqual(texts({ profiles: null, manage: true }), ['per Ana', 'per Bea', 'per chi gestisce']);
    assert.equal(db.listNotifications({ profiles: [], manage: false }).items.length, 0);
    const bea = db.listNotifications({ profiles: ['bea'], manage: false });
    assert.equal(bea.unread, 1);
    assert.equal(bea.items[0].jobId, 'job-1');
  });

  it('never marks as read a row the person does not see, and a key is told once', () => {
    const beaRow = db.listNotifications({ profiles: ['bea'], manage: false }).items[0];
    assert.equal(db.readNotifications({ profiles: ['ana'], manage: false }, [beaRow.id]), 0);
    assert.equal(db.readNotifications({ profiles: ['ana'], manage: false }, undefined), 1);
    assert.equal(db.listNotifications({ profiles: ['ana'], manage: false }).unread, 0);
    assert.equal(db.listNotifications({ profiles: ['bea'], manage: false }).unread, 1);
    assert.equal(db.addNotification({ profileId: 'ana', kind: 'postings', key: 'k1', text: 'ancora', at }), false);
  });
});

describe('«annunci nuovi»', () => {
  const cara = profileOf('cara');

  it('counts the postings scored from the alert score, each once, until the row is read', () => {
    const good = seed('cara', 85);
    assert.equal(notePosting(seed('cara', 60), cara), false, 'under the alert score');
    assert.equal(notePosting(good, cara), true);
    assert.equal(notePosting(good, cara), false, 'scored again: counted once');
    assert.equal(notePosting(seed('cara', 90), cara), true);
    let rows = db.listNotifications({ profiles: ['cara'], manage: false }).items;
    assert.deepEqual(rows.map((n) => n.text), [postingsText(2, 80)]);
    assert.equal(rows[0].text, '2 annunci nuovi da 80 in su');
    db.readNotifications({ profiles: ['cara'], manage: false }, undefined);
    notePosting(seed('cara', 81), cara);
    rows = db.listNotifications({ profiles: ['cara'], manage: false }).items;
    assert.deepEqual(rows.map((n) => [n.text, n.read]), [['1 annuncio nuovo da 80 in su', false], ['2 annunci nuovi da 80 in su', true]]);
  });

  it('leaves out a posting saved already, or found long ago and scored only now', () => {
    assert.equal(notePosting(seed('cara', 95, { state: 'saved' }), cara), false);
    const old = seed('cara', 95);
    db.db.prepare('UPDATE jobs SET first_seen_at = ? WHERE id = ?').run(ago(5 * DAY), old);
    assert.equal(notePosting(old, cara), false);
  });
});

describe('follow-ups', () => {
  it('tells each application due once; without Telegram the bell is the reminder', () => {
    const dora = profileOf('dora', { followUpDays: 7 });
    const job = seed('dora', 70, { state: 'applied', appliedDaysAgo: 10 });
    seed('dora', 70, { state: 'applied', appliedDaysAgo: 2 });
    assert.equal(noteFollowUps(dora), 1);
    assert.equal(noteFollowUps(dora), 0, 'marked as reminded: not due again');
    const [row] = db.listNotifications({ profiles: ['dora'], manage: false }).items;
    assert.equal(row.jobId, job);
    assert.match(row.text, /^Candidatura senza risposta da 10 giorni: Segretario\/a · Atlas$/);
  });

  it('tells none with follow-ups switched off', () => {
    const eva = profileOf('eva', { followUpDays: 0 });
    seed('eva', 70, { state: 'applied', appliedDaysAgo: 30 });
    assert.equal(noteFollowUps(eva), 0);
  });
});

describe('problems', () => {
  const rows = () => db.listNotifications({ profiles: [], manage: true }).items.filter((n) => n.kind === 'problem');

  it('a row when one starts, its end when it goes, the same row when it comes back within the hour', () => {
    const t0 = new Date();
    assert.equal(noteProblems([{ key: 'llm', text: "L'AI non risponde da 35 minuti." }], t0), true);
    assert.equal(noteProblems([{ key: 'llm', text: "L'AI non risponde da 50 minuti." }], new Date(t0.getTime() + 15 * 60_000)), false);
    assert.equal(rows().length, 1);
    noteProblems([], new Date(t0.getTime() + 30 * 60_000));
    assert.equal(rows()[0].ended, true);
    noteProblems([{ key: 'llm', text: 'di nuovo' }], new Date(t0.getTime() + 45 * 60_000));
    assert.deepEqual(rows().map((n) => n.ended), [false], 'back within the hour: the same row');
    noteProblems([], new Date(t0.getTime() + 60 * 60_000));
    noteProblems([{ key: 'llm', text: 'il giorno dopo' }], new Date(t0.getTime() + DAY));
    assert.deepEqual(rows().map((n) => [n.text, n.ended]), [['il giorno dopo', false], ["L'AI non risponde da 35 minuti.", true]]);
  });
});

describe('the clean-up', () => {
  it('drops rows read a month ago and any row past three months, not a problem still going on', () => {
    profileOf('fede');
    const old = ago(40 * DAY);
    db.addNotification({ profileId: 'fede', kind: 'postings', key: 'read-long-ago', text: 'vecchia', at: old });
    db.addNotification({ profileId: 'fede', kind: 'postings', key: 'unread', text: 'non letta', at: old });
    db.addNotification({ profileId: null, kind: 'problem', key: 'going-on', text: 'ancora', target: 'disk', at: old });
    db.db.prepare("UPDATE notifications SET read_at = ? WHERE key IN ('read-long-ago', 'going-on')").run(old);
    db.pruneNotifications();
    const keys = (db.db.prepare('SELECT key FROM notifications').all() as { key: string }[]).map((r) => r.key);
    assert.ok(!keys.includes('read-long-ago'));
    assert.ok(keys.includes('unread') && keys.includes('going-on'));
  });

  it('shows at most «9+» on the bell', () => {
    assert.deepEqual([0, 1, 9, 10, 40].map(unreadBadge), ['', '1', '9', '9+', '9+']);
  });
});
