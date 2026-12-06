import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { UserState } from '../../../shared/types.ts';
import type { PostingToCheck } from '../src/db.ts';
import { HttpError } from '../src/sources/http.ts';
import type { AdzunaJob, ListedAnswer } from '../src/sources/adzuna.ts';

// Whether Adzuna still lists a saved posting (#240): once a day, a search by the exact title. Still listed: «controllato
// 2 h fa» on the card; no longer found: «Forse scaduto», and the posting stays where it is. One story: each step starts
// from the previous one. Adzuna's answers are invented here (the address is never called).

const db = await import('../src/db.ts');
const { checkExpiry } = await import('../src/expiry.ts');
const { ADZUNA_CHECKS_PER_DAY, adzunaChecksLeft, listedIn } = await import('../src/sources/adzuna.ts');

const DAY = 86_400_000;
const start = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const P = 'adz-a';

function seed(id: string, s: { source?: 'adzuna' | 'freehire'; title?: string; company?: string; state?: UserState } = {}) {
  const job = db.upsertJob({
    source: s.source ?? 'adzuna', sourceId: id, title: s.title ?? `Impiegato/a ${id}`, company: s.company ?? `Ditta ${id}`,
    location: 'Borgonuovo (XX)', url: `https://example.com/${id}`,
  }).row;
  db.db.prepare('UPDATE jobs SET first_seen_at = ? WHERE id = ?').run(iso(start - 2 * DAY), job.id);
  const listed = job.duplicate_of ?? job.id;
  db.createMatch(listed, P, 'q', null);
  db.db.prepare('UPDATE matches SET status = ?, score = 70, user_state = ? WHERE job_id = ? AND profile_id = ?')
    .run('scored', s.state ?? 'saved', listed, P);
  return job;
}

/** Adzuna's answers by its id ('refused': a 400; 'down': a 503); asked lists the ids asked about, in order */
const answers = new Map<string, ListedAnswer | 'refused' | 'down'>();
let asked: string[] = [];
const askListed = async (c: PostingToCheck): Promise<ListedAnswer> => {
  asked.push(c.sourceId);
  const a = answers.get(c.sourceId) ?? 'listed';
  if (a === 'refused' || a === 'down') throw new HttpError(a === 'refused' ? 400 : 503, 'https://api.adzuna.com/v1/api/jobs/it/search/1');
  return a;
};
const freehireOpen = async (slug: string) => ({ public_slug: slug, title: 'Annuncio', closed_at: null });
const run = (when: number) => {
  asked = [];
  return checkExpiry(when, freehireOpen, async () => 'open', askListed);
};
const check = (jobId: string) => db.getMatch(jobId, P)!.openCheck;

describe('what one search by the exact title says', () => {
  const posting = { sourceId: '42', title: 'Impiegato/a amministrativo/a', company: 'Studio Verdi' };
  const hit = (j: Partial<AdzunaJob>): AdzunaJob => ({ id: '1', title: 'Altro', redirect_url: 'https://example.com', ...j });

  it('finds it by its id, or by its title and company under a new id (a repost)', () => {
    assert.equal(listedIn(posting, { count: 2, results: [hit({ id: '7' }), hit({ id: 42 })] }), 'listed');
    assert.equal(listedIn(posting, { count: 1, results: [hit({ id: '9', title: 'Impiegato/a <b>amministrativo/a</b>', company: { display_name: 'STUDIO VERDI' } })] }), 'listed');
    // The same title from another company is another posting
    assert.equal(listedIn(posting, { count: 1, results: [hit({ id: '9', title: posting.title, company: { display_name: 'Bar Centrale' } })] }), 'missing');
  });

  it('says it is gone only with the whole list in hand, and concludes nothing from a full page', () => {
    assert.equal(listedIn(posting, { count: 0, results: [] }), 'missing');
    assert.equal(listedIn(posting, { count: 3, results: [hit({}), hit({ id: '2' }), hit({ id: '3' })] }), 'missing');
    // A search that didn't narrow (or the posting beyond the first page)
    const page = Array.from({ length: 50 }, (_, i) => hit({ id: String(100 + i) }));
    assert.equal(listedIn(posting, { count: 50, results: page }), 'unknown');
    assert.equal(listedIn(posting, { count: 1200, results: page }), 'unknown');
    assert.equal(listedIn(posting, { count: 60, results: page.slice(0, 10) }), 'unknown');
  });
});

describe('Adzuna\'s saved postings, asked about once a day', () => {
  const kept = seed('101');
  const gone = seed('102');
  const unsure = seed('103');
  const refused = seed('104');
  // Not asked: not saved
  const inbox = seed('105', { state: 'new' });
  const hidden = seed('106', { state: 'hidden' });

  it('asks about the saved ones only, and keeps what each answer says', async () => {
    answers.set('102', 'missing');
    answers.set('103', 'unknown');
    answers.set('104', 'refused');
    const r = await run(start);
    assert.deepEqual([...asked].sort(), ['101', '102', '103', '104']);
    assert.deepEqual(r.adzuna, { asked: 3, listed: 1, missing: 1, gone: ['«Impiegato/a 102» (Ditta 102)'], failed: 1 });
    assert.deepEqual(check(kept.id), { source: 'adzuna', listedAt: iso(start), missingSince: null });
    assert.deepEqual(check(gone.id), { source: 'adzuna', listedAt: null, missingSince: iso(start) });
    // Nothing concluded, a refusal: nothing to say on the card
    assert.equal(check(unsure.id), null);
    assert.equal(check(refused.id), null);
    assert.equal(check(inbox.id), null);
    assert.equal(check(hidden.id), null);
  });

  it('leaves a posting no longer found where it is: Adzuna never says it closed', () => {
    assert.equal(db.getMatch(gone.id, P)!.userState, 'saved');
    assert.equal(db.getMatch(gone.id, P)!.closedAt, null);
  });

  it('asks again only a day later, and a posting found again is listed again', async () => {
    await run(start + 3_600_000);
    assert.deepEqual(asked, []);
    answers.set('102', 'listed');
    answers.set('101', 'unknown');
    await run(start + DAY);
    assert.deepEqual([...asked].sort(), ['101', '102', '103', '104']);
    assert.deepEqual(check(gone.id), { source: 'adzuna', listedAt: iso(start + DAY), missingSince: null });
    // Nothing concluded today: yesterday's answer stands
    assert.deepEqual(check(kept.id), { source: 'adzuna', listedAt: iso(start), missingSince: null });
  });

  it('keeps the first day it went missing while it stays missing', async () => {
    answers.set('101', 'missing');
    await run(start + 2 * DAY);
    answers.set('101', 'missing');
    await run(start + 3 * DAY);
    assert.deepEqual(check(kept.id), { source: 'adzuna', listedAt: iso(start), missingSince: iso(start + 2 * DAY) });
  });

  it('stops for the day when Adzuna is out of reach', async () => {
    for (const id of ['101', '102', '103', '104']) answers.set(id, 'down');
    const r = await run(start + 4 * DAY);
    assert.equal(asked.length, 1);
    assert.equal(r.adzuna!.failed, 1);
    assert.match(r.adzuna!.error ?? '', /503/);
  });
});

describe('a posting listed by Adzuna and freehire', () => {
  it('says it is still listed while one of its sources lists it', async () => {
    const listed = seed('201', { title: 'Contabile', company: 'Studio Rossi' });
    seed('rossi-contabile', { source: 'freehire', title: 'Contabile', company: 'Studio Rossi' });
    answers.clear();
    answers.set('201', 'missing');
    await run(start + 6 * DAY);
    // freehire still shows it: the card says when, not «Forse scaduto»
    assert.deepEqual(check(listed.id), { source: 'freehire', listedAt: iso(start + 6 * DAY), missingSince: null });
  });
});

describe('the checks\' share of the daily budget', () => {
  it('asks about at most ADZUNA_CHECKS_PER_DAY postings a day', async () => {
    for (let i = 0; i < ADZUNA_CHECKS_PER_DAY + 3; i++) seed(`3${String(i).padStart(2, '0')}`);
    answers.clear();
    // The answers here are invented, so nothing was counted: the whole share is left
    assert.equal(adzunaChecksLeft(), ADZUNA_CHECKS_PER_DAY);
    await run(start + 8 * DAY);
    assert.equal(asked.length, ADZUNA_CHECKS_PER_DAY);
  });
});
