import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import type { ArchiveQuery } from '../src/db.ts';
import type { FilterResult } from '../../../shared/types.ts';

// The database on a scratch folder (DATA_DIR): never the real one
process.env.DATA_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
const db = await import('../src/db.ts');

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
let serial = 0;

interface Seed {
  title?: string;
  company?: string;
  location?: string;
  /** Days since the job was first seen (0: now) */
  age?: number;
  status?: 'pending' | 'scored' | 'filtered';
  score?: number;
  trust?: number | null;
  state?: 'new' | 'saved' | 'applied' | 'hidden' | 'expired';
  notified?: boolean;
  track?: string;
  km?: number | null;
  facts?: object;
  description?: string;
  filter?: FilterResult;
}

/** One job with its match for `profile`, as the pipeline would leave it; returns the job id */
function seed(profile: string, s: Seed = {}): string {
  const n = ++serial;
  const job = db.upsertJob({
    source: 'freehire', sourceId: `${profile}-${n}`, title: s.title ?? `Impiegato/a ${n}`, company: s.company ?? `Azienda ${profile} ${n}`,
    location: s.location ?? 'Borgonuovo (XX)', url: `https://example.com/${profile}/${n}`, description: s.description,
  }).row;
  db.db.prepare('UPDATE jobs SET first_seen_at = ?, facts = ? WHERE id = ?')
    .run(daysAgo(s.age ?? 0), s.facts ? JSON.stringify(s.facts) : null, job.id);
  db.createMatch(job.id, profile, 'q', null);
  db.db.prepare(
    `UPDATE matches SET status = ?, score = ?, trust = ?, user_state = ?, notified_at = ?, track = ?, distance_km = ?, filter_kind = ?, filter_value = ?
     WHERE job_id = ? AND profile_id = ?`,
  ).run(
    s.status ?? 'scored', s.status === 'pending' || s.status === 'filtered' ? null : (s.score ?? 60), s.trust === undefined ? 70 : s.trust,
    s.state ?? 'new', s.notified ? daysAgo(s.age ?? 0) : null, s.track ?? 'office', s.km ?? null,
    ...(s.status === 'filtered' ? [s.filter?.kind ?? 'out-of-area', s.filter?.value ?? 'altrove'] : [null, null]), job.id, profile,
  );
  return job.id;
}

function seedMany(n: number, profile: string, s: (i: number) => Seed = () => ({})): string[] {
  db.db.exec('BEGIN');
  try {
    return Array.from({ length: n }, (_, i) => seed(profile, s(i)));
  } finally {
    db.db.exec('COMMIT');
  }
}

const ids = (list: { jobId: string }[]) => list.map((m) => m.jobId);
const page = (profile: string, q: Partial<ArchiveQuery> & Pick<ArchiveQuery, 'bucket'>) =>
  db.listArchive(profile, { sort: 'score', offset: 0, limit: 50, ...q });

describe('job lists past 1000 postings', () => {
  it('lists every saved job, application and job in "Da vedere", however many', () => {
    const inbox = seedMany(1100, 'big', (i) => ({ score: i % 100, age: i % 20, notified: i % 7 === 0 }));
    const saved = seedMany(5, 'big', () => ({ state: 'saved', age: 80 }));
    const applied = seedMany(3, 'big', () => ({ state: 'applied', age: 60, status: 'filtered' }));
    const old = seedMany(30, 'big', () => ({ age: 30, notified: true }));
    const filtered = seedMany(20, 'big', () => ({ status: 'filtered' }));
    const hidden = seedMany(10, 'big', () => ({ state: 'hidden' }));
    const expired = seedMany(4, 'big', (i) => ({ state: 'expired', age: i * 10 }));

    const listed = new Set(ids(db.listMatches('big')));
    assert.equal(listed.size, 1100 + 5 + 3);
    for (const id of [...inbox, ...saved, ...applied]) assert.ok(listed.has(id), id);
    // Sent to Telegram but older than the window: in the archive's old list, not pinned to the main one
    for (const id of [...old, ...filtered, ...hidden, ...expired]) assert.ok(!listed.has(id), id);
    assert.deepEqual(db.archiveCounts('big'), { hidden: 10, expired: 4, old: 30, filtered: 20 });
    // Marked as expired: in their own archive list, however old
    assert.deepEqual(new Set(ids(page('big', { bucket: 'expired' }).matches)), new Set(expired));
  });

  it('pages an archive list: every job once, in the list order, with the total on each page', () => {
    seedMany(120, 'pages', (i) => ({ age: 25 + (i % 40), score: (i * 37) % 101 }));
    seed('pages', { age: 2 }); // in "Da vedere": not in the old list
    const seen: string[] = [];
    const scores: number[] = [];
    for (let offset = 0; offset < 200; offset += 50) {
      const p = page('pages', { bucket: 'old', offset });
      assert.equal(p.total, 120);
      assert.equal(p.matches.length, Math.min(50, Math.max(120 - offset, 0)));
      seen.push(...ids(p.matches));
      scores.push(...p.matches.map((m) => m.score ?? 0));
    }
    assert.equal(seen.length, 120);
    assert.equal(new Set(seen).size, 120);
    assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
    // Only the counts
    const counts = page('pages', { bucket: 'old', limit: 0 });
    assert.deepEqual(counts.matches, []);
    assert.equal(counts.total, 120);
    assert.equal(counts.counts.old, 120);
  });

  it('orders the archive as the list does: scored by score, then waiting, then the rest; or the newest first', () => {
    const waiting = seed('order', { state: 'hidden', status: 'pending' });
    const low = seed('order', { state: 'hidden', score: 10 });
    const high = seed('order', { state: 'hidden', score: 90 });
    const discarded = seed('order', { state: 'hidden', status: 'filtered' });
    // Same score: the posting that names its employer first (an agency's anonymous posting after it)
    const anonymous = seed('order', { state: 'hidden', score: 50, company: 'Lavoro Subito Agenzia per il lavoro', facts: { intermediary: true } });
    const named = seed('order', { state: 'hidden', score: 50, company: 'Bar Centrale' });
    assert.deepEqual(ids(page('order', { bucket: 'hidden' }).matches), [high, named, anonymous, low, waiting, discarded]);

    const older = seed('recent', { state: 'hidden', age: 3, score: 90 });
    const newer = seed('recent', { state: 'hidden', age: 1, score: 10 });
    assert.deepEqual(ids(page('recent', { bucket: 'hidden', sort: 'recent' }).matches), [newer, older]);
  });

  it('filters the archive by role, zone, distance and words, as the list does', () => {
    const shop = seed('filters', { status: 'filtered', track: 'retail', location: 'Collealto, Lombardia', km: 4, title: 'Commesso/a' });
    const office = seed('filters', { status: 'filtered', track: 'office', location: 'Valfonda (XX)', km: 25, title: 'Segretario/a' });
    const far = seed('filters', { status: 'filtered', track: 'office', location: 'Collealto', km: null, title: 'Receptionist',
      company: 'Agenzia Lavoro Facile', facts: { employer: 'Studio Dentistico Sorriso' } });
    const f = (q: Partial<ArchiveQuery>) => ids(page('filters', { bucket: 'filtered', ...q }).matches).sort();
    assert.deepEqual(f({ track: 'retail' }), [shop]);
    assert.deepEqual(f({ place: 'Collealto' }), [far, shop].sort());
    // Jobs with no known distance always pass
    assert.deepEqual(f({ maxKm: 10 }), [far, shop].sort());
    // The employer named in the posting counts for the search, in any case
    assert.deepEqual(f({ query: '  DENTISTICO ' }), [far]);
    assert.deepEqual(f({ query: 'valfonda' }), [office]);
    assert.equal(page('filters', { bucket: 'filtered', track: 'retail' }).total, 1);
    // The zones of the whole list, most frequent first
    assert.deepEqual(page('filters', { bucket: 'filtered', track: 'retail' }).places, [['Collealto', 2], ['Valfonda', 1]]);
  });

  it('searches any list, the text too: what the title, the company or the place says first, then the newest', () => {
    const text = 'Uso di Excel e del gestionale.';
    const inText = seed('search', { title: 'Contabile', description: text, age: 1 });
    const older = seed('search', { title: 'Tutor Excel', score: 10, trust: 10, age: 3 });
    const waiting = seed('search', { title: 'Esperto/a Excel', status: 'pending', age: 2 });
    seed('search', { title: 'Autista', description: 'Patente C.' });
    const elsewhere = {
      saved: seed('search', { state: 'saved', description: text }), applied: seed('search', { state: 'applied', description: text }),
      hidden: seed('search', { state: 'hidden', description: text }), expired: seed('search', { state: 'expired', description: text }),
      old: seed('search', { age: 30, description: text }), filtered: seed('search', { status: 'filtered', description: text }),
    };
    const found = (q: Partial<ArchiveQuery> & Pick<ArchiveQuery, 'bucket'>) => page('search', { sort: 'recent', query: 'excel', ...q });
    // Nothing hides a posting here: a low score, one that looks unreliable, one still in valutazione
    assert.deepEqual(ids(found({ bucket: 'inbox' }).matches), [waiting, older, inText]);
    assert.deepEqual(ids(found({ bucket: 'inbox', limit: 1, offset: 2 }).matches), [inText]);
    assert.equal(found({ bucket: 'inbox' }).total, 3);
    for (const bucket of ['saved', 'applied', 'hidden', 'expired', 'old', 'filtered'] as const) {
      assert.deepEqual(ids(found({ bucket }).matches), [elsewhere[bucket]], bucket);
    }
    // With the profile's «Netto minimo», which has a parameter of its own in the order
    assert.equal(found({ bucket: 'inbox', sort: 'score', minNet: 1500 }).matches.at(-1)?.jobId, inText);
  });

  it('counts the places and the excluded words over every posting, archive included', () => {
    seed('words', { status: 'filtered', filter: { kind: 'keyword', value: 'provvigion' }, location: 'Collealto' });
    seed('words', { status: 'filtered', filter: { kind: 'keyword', value: 'Provvigion' }, location: 'Collealto (XX)', age: 50 });
    seed('words', { status: 'filtered', filter: { kind: 'out-of-area', value: 'Valfonda' }, location: 'Valfonda' });
    seed('words', { location: '' });
    seed('words', { status: 'filtered', filter: { kind: 'language', value: 'de' }, location: 'Collealto' });
    seed('words', { status: 'filtered', filter: { kind: 'foreign-language', value: 'de' }, location: 'Collealto' });
    assert.deepEqual(db.exclusionCounts('words'), { provvigion: 2 });
    assert.deepEqual(db.languageExclusionCounts('words'), { de: 2 });
    assert.deepEqual(db.seenPlaces('words'), ['Collealto', 'Valfonda']);
  });
});

describe('alerts past 1000 postings', () => {
  it('gives the daily summary every job not sent yet since alerts were switched on, best first', () => {
    seedMany(1050, 'digest', () => ({ score: 30, age: 1 })); // below the threshold
    const since = daysAgo(5);
    const good = seed('digest', { score: 70, age: 1 });
    const best = seed('digest', { score: 95, age: 2 });
    seed('digest', { score: 90, age: 1, notified: true });
    seed('digest', { score: 90, age: 1, state: 'hidden' });
    seed('digest', { score: 90, age: 1, state: 'expired' });
    seed('digest', { score: 90, age: 1, state: 'saved' });
    seed('digest', { score: 90, age: 6 }); // found before alerts were on
    seed('digest', { status: 'filtered', age: 1 });
    assert.deepEqual(ids(db.alertCandidates('digest', since, 50)), [best, good]);
  });

  it('resends the best recent jobs, sent before or not, never the hidden, expired or suspicious ones', () => {
    const since = daysAgo(3);
    const sent = seed('resend', { score: 90, notified: true, age: 1 });
    const saved = seed('resend', { score: 80, state: 'saved', age: 1 });
    const fresh = seed('resend', { score: 70, age: 1 });
    seed('resend', { score: 99, state: 'hidden', age: 1 });
    seed('resend', { score: 99, state: 'expired', notified: true, age: 1 });
    seed('resend', { score: 99, trust: 20, age: 1 });
    seed('resend', { score: 99, age: 5 });
    seed('resend', { score: 40, age: 1 });
    assert.deepEqual(ids(db.bestScored('resend', since, 50, 40, 15)), [sent, saved, fresh]);
    assert.deepEqual(ids(db.bestScored('resend', since, 50, 40, 2)), [sent, saved]);
  });

  it('keeps the alerts over the hourly cap in the database until a message counts them', () => {
    const [a, b, c] = seedMany(3, 'cap', () => ({ score: 80 }));
    for (const id of [a!, b!, c!]) db.markNotifyDeferred(id, 'cap');
    assert.ok(db.profilesWithDeferredAlerts().includes('cap'));
    // Hidden meanwhile: no longer worth a mention; sent later (a resend): neither
    db.setUserState(b!, 'cap', 'hidden');
    db.markNotified(c!, 'cap', 123);
    assert.deepEqual(db.deferredAlerts('cap'), [a]);
    // A new one put off while the message was on its way stays for the next one
    const [d] = seedMany(1, 'cap', () => ({ score: 80 }));
    db.markNotifyDeferred(d!, 'cap');
    db.clearDeferredAlerts('cap', [a!]);
    assert.deepEqual(db.deferredAlerts('cap'), [d]);
    db.clearDeferredAlerts('cap', [d!]);
    assert.deepEqual(db.deferredAlerts('cap'), []);
    assert.ok(!db.profilesWithDeferredAlerts().includes('cap'));
  });
});

// The fixed tags of a card (#212), worked out as the list is read: the language from the description (jr_lang)
describe('how and where a job is done, and its language, on each match', () => {
  it('come with the list and with one match', () => {
    const remote = seed('tags', { location: 'Da remoto · Spain', facts: { workMode: null } });
    const english = 'We are looking for an engineer to join our team. You will work with the product team and build the '
      + 'services of the company. Your skills: experience with the cloud, and the will to learn with us.';
    db.db.prepare('UPDATE jobs SET description = ? WHERE id = ?').run(english, remote);
    const office = seed('tags', { location: 'Borgonuovo (XX)', facts: { workMode: 'sede' } });
    const byId = new Map(db.listMatches('tags').map((m) => [m.jobId, m]));
    assert.deepEqual(
      [byId.get(remote)?.workMode, byId.get(remote)?.country, byId.get(remote)?.language],
      ['remoto', 'Spagna', 'en'],
    );
    assert.deepEqual([byId.get(office)?.workMode, byId.get(office)?.country, byId.get(office)?.language], ['sede', null, null]);
    assert.equal(db.getMatch(remote, 'tags')?.language, 'en');
  });
});
