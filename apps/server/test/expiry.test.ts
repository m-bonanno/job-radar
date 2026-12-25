import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import type { UserState } from '../../../shared/types.ts';
import type { FreehireJob } from '../src/sources/freehire-map.ts';
import { HttpError, SourcePausedError } from '../src/sources/http.ts';
import { UnexpectedPageError } from '../src/sources/cliclavoro.ts';

// Postings no longer open go to «Scaduti» by themselves (expiry.ts): freehire is asked about the ones still in
// «Da vedere» or «Salvati» once a day, and a last day to apply that is past moves a posting too. One story: each
// step starts from the previous one. freehire's answers are invented here; its address is tested at the end.

const db = await import('../src/db.ts');
const { checkExpiry } = await import('../src/expiry.ts');
const { setSetting } = db;

const DAY = 86_400_000;
const at = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const day = (ms: number) => iso(ms).slice(0, 10);
const P = 'exp-a';
const Q = 'exp-b';
const R = 'exp-c';

/** A posting and its matches: `states` per profile (P's first), found `foundDaysAgo` days ago */
function seed(slug: string, s: {
  source?: 'freehire' | 'jooble' | 'cliclavoro'; title?: string; company?: string; applyBy?: string; via?: string;
  foundDaysAgo?: number; states?: [string, UserState][]; filtered?: boolean;
} = {}) {
  const job = db.upsertJob({
    source: s.source ?? 'freehire', sourceId: slug, title: s.title ?? `Impiegato/a ${slug}`, company: s.company ?? `Ditta ${slug}`,
    location: 'Borgonuovo (XX)', url: `https://example.com/${slug}`, applyBy: s.applyBy, via: s.via,
  }).row;
  db.db.prepare('UPDATE jobs SET first_seen_at = ? WHERE id = ?').run(iso(at - (s.foundDaysAgo ?? 2) * DAY), job.id);
  const listed = job.duplicate_of ?? job.id;
  for (const [profile, state] of s.states ?? [[P, 'new']]) {
    db.createMatch(listed, profile, 'q', null);
    db.db.prepare('UPDATE matches SET status = ?, score = 70, user_state = ? WHERE job_id = ? AND profile_id = ?')
      .run(s.filtered ? 'filtered' : 'scored', state, listed, profile);
  }
  return job;
}
const stateOf = (jobId: string, profile = P) => db.getMatch(jobId, profile)?.userState;

/**
 * freehire's answers by slug: a posting (open unless closed_at), null for 404; 'slow' for a 429, 'refused' for a
 * 400, 'down' for a 503, 'garbled' for an answer that isn't JSON. Open when unlisted.
 */
type Answer = Partial<FreehireJob> | null | 'slow' | 'refused' | 'down' | 'garbled';
const answers = new Map<string, Answer>();
const STATUS = { slow: 429, refused: 400, down: 503 } as const;
let asked: string[] = [];
const ask = async (slug: string): Promise<FreehireJob | undefined> => {
  asked.push(slug);
  const a = answers.get(slug);
  if (a === 'garbled') return JSON.parse('<html>');
  if (typeof a === 'string') throw new HttpError(STATUS[a], `https://freehire.me/api/v1/jobs/${slug}`);
  return a === null ? undefined : { public_slug: slug, title: 'Annuncio', closed_at: null, ...a };
};
const checkedAt = (slug: string) =>
  (db.db.prepare('SELECT open_checked_at AS t FROM jobs WHERE id = ?').get(`freehire:${slug}`) as { t: string | null }).t;
const run = (when: number) => {
  asked = [];
  return checkExpiry(when, ask);
};

after(() => setSetting('option:freehire.enabled', 'true'));

describe('postings no longer open', () => {
  // Asked about: in «Da vedere» or «Salvati» for some profile, found more than a day ago
  const closed = seed('chiuso', { states: [[P, 'new'], [Q, 'applied'], [R, 'hidden']] });
  const closedSaved = seed('chiuso-salvato', { states: [[P, 'saved']] });
  const pastDay = seed('termine-passato');
  const futureDay = seed('termine-futuro');
  const gone = seed('sparito');
  const open = seed('aperto');
  const oldSaved = seed('salvato-vecchio', { foundDaysAgo: 40, states: [[P, 'saved']] });
  // A jooble posting listed for a freehire twin (same title, employer and town): the twin is asked about
  const listed = seed('jooble-1', { source: 'jooble', title: 'Contabile', company: 'Studio Verdi' });
  const twin = seed('gemello', { title: 'Contabile', company: 'Studio Verdi' });
  // Not asked about
  seed('scartato', { filtered: true });
  seed('vecchio', { foundDaysAgo: 30 });
  seed('appena-trovato', { foundDaysAgo: 0.1 });
  seed('solo-candidatura', { states: [[P, 'applied']] });
  seed('nascosto', { states: [[P, 'hidden']] });
  seed('jooble-2', { source: 'jooble' });

  answers.set('chiuso', { closed_at: iso(at - DAY) });
  answers.set('chiuso-salvato', { closed_at: iso(at - 3 * DAY) });
  answers.set('termine-passato', { application_deadline: day(at - 10 * DAY) });
  answers.set('termine-futuro', { application_deadline: day(at + 10 * DAY) });
  answers.set('sparito', null);
  answers.set('gemello', { closed_at: iso(at - DAY) });

  it('asks freehire only about the postings still to decide on, and moves the closed ones and the ones past their last day', async () => {
    assert.equal(twin.duplicate_of, listed.id);
    const r = await run(at);
    assert.deepEqual(asked.sort(), ['aperto', 'chiuso', 'chiuso-salvato', 'gemello', 'salvato-vecchio', 'sparito', 'termine-futuro', 'termine-passato']);
    assert.deepEqual({ ...r }, { asked: 8, closed: 3, missing: 1, failed: 0, wholeText: 0, moved: 4 });
    assert.equal(stateOf(closed.id), 'expired');
    assert.equal(stateOf(closedSaved.id), 'expired');
    assert.equal(stateOf(pastDay.id), 'expired');
    assert.equal(stateOf(listed.id), 'expired');
    // An application keeps its state, a hidden posting stays hidden (and keeps its weak «no»)
    assert.equal(stateOf(closed.id, Q), 'applied');
    assert.equal(stateOf(closed.id, R), 'hidden');
    // Still open, or no longer shown by freehire (not taken as closed)
    for (const j of [futureDay, gone, open, oldSaved]) assert.equal(stateOf(j.id), j === oldSaved ? 'saved' : 'new');
  });

  it('shows why on the card: when it closed, or its last day to apply', () => {
    assert.equal(db.getMatch(closed.id, P)?.closedAt, iso(at - DAY));
    assert.equal(db.getMatch(listed.id, P)?.closedAt, iso(at - DAY));
    assert.equal(db.getMatch(pastDay.id, P)?.applyBy, day(at - 10 * DAY));
    assert.equal(db.getMatch(futureDay.id, P)?.applyBy, day(at + 10 * DAY));
    assert.equal(db.getMatch(open.id, P)?.applyBy, null);
    assert.equal(db.getMatch(gone.id, P)?.closedAt, null);
    // What the cards say (#240): still shown, or no longer shown since this run
    assert.deepEqual(db.getMatch(open.id, P)?.openCheck, { source: 'freehire', listedAt: iso(at), missingSince: null });
    assert.deepEqual(db.getMatch(gone.id, P)?.openCheck, { source: 'freehire', listedAt: null, missingSince: iso(at) });
  });

  it('asks again only a day later (the one just found too), and never moves a posting put back by the user', async () => {
    assert.deepEqual({ ...(await run(at + 3_600_000)) }, { asked: 0, closed: 0, missing: 0, failed: 0, wholeText: 0, moved: 0 });
    db.setUserState(closed.id, P, 'new');
    db.setUserState(pastDay.id, P, 'saved');
    const r = await run(at + DAY);
    assert.deepEqual(asked.sort(), ['aperto', 'appena-trovato', 'salvato-vecchio', 'sparito', 'termine-futuro']);
    assert.equal(r.moved, 0);
    assert.equal(stateOf(closed.id), 'new');
    assert.equal(stateOf(pastDay.id), 'saved');
  });

  it('stops asking when freehire asks to slow down, and asks the rest at the next run', async () => {
    for (const slug of ['aperto', 'appena-trovato', 'salvato-vecchio', 'sparito', 'termine-futuro']) answers.set(slug, 'slow');
    const r = await run(at + 2 * DAY + 3_600_000);
    assert.equal(asked.length, 1);
    assert.deepEqual({ asked: r.asked, moved: r.moved }, { asked: 0, moved: 0 });
    assert.match(r.error ?? '', /HTTP 429 from freehire\.me/);
    // Not marked as asked: the first in line at the next run too
    assert.equal(checkedAt(asked[0]!), iso(at + DAY));
  });

  it('moves a posting past the last day its search stated, with freehire turned off and without asking', async () => {
    setSetting('option:freehire.enabled', 'false');
    const stated = seed('termine-dalla-ricerca', { applyBy: day(at - 5 * DAY), states: [[P, 'saved']] });
    const r = await run(at + 3 * DAY);
    assert.deepEqual(asked, []);
    assert.equal(r.moved, 1);
    assert.equal(stateOf(stated.id), 'expired');
    setSetting('option:freehire.enabled', 'true');
  });

  it('keeps the last day a search states on its own copy, follows it when it moves, and shows it on the listed one', () => {
    const first = seed('jooble-3', { source: 'jooble', title: 'Receptionist', company: 'Hotel Belvedere' });
    const repost = (applyBy: string) => db.upsertJob({
      source: 'freehire', sourceId: 'gemello-2', title: 'Receptionist', company: 'Hotel Belvedere', location: 'Borgonuovo (XX)',
      url: 'https://example.com/gemello-2', applyBy,
    }).row;
    const copy = repost('2027-01-15');
    assert.equal(copy.duplicate_of, first.id);
    assert.equal(db.getJob(first.id)?.apply_by, null);
    assert.equal(db.getMatch(first.id, P)?.applyBy, '2027-01-15');
    repost('2027-01-31');
    assert.equal(db.getJob(copy.id)?.apply_by, '2027-01-31');
    assert.equal(db.getMatch(first.id, P)?.applyBy, '2027-01-31');
  });

  it('reads the copies together: a repost still open keeps the posting open, and the latest last day counts', async () => {
    const t = at + 4 * DAY;
    const original = seed('originale', { title: 'Magazziniere/a', company: 'Logistica Nord', applyBy: day(t - 2 * DAY) });
    const reposted = seed('ripubblicato', { title: 'Magazziniere/a', company: 'Logistica Nord', applyBy: day(t + 5 * DAY) });
    assert.equal(reposted.duplicate_of, original.id);
    // freehire answers again; the repost closed and the original is still open (each copy is asked about on its own)
    answers.clear();
    answers.set('ripubblicato', { closed_at: iso(t - DAY) });
    await run(t);
    assert.ok(asked.includes('originale') && asked.includes('ripubblicato'));
    assert.equal(stateOf(original.id), 'new');
    assert.deepEqual([db.getMatch(original.id, P)?.closedAt, db.getMatch(original.id, P)?.applyBy], [null, day(t + 5 * DAY)]);
    // Then the original closes too: closed, from when the last copy did
    answers.set('originale', { closed_at: iso(t) });
    await run(t + DAY);
    assert.equal(stateOf(original.id), 'expired');
    assert.equal(db.getMatch(original.id, P)?.closedAt, iso(t));
  });

  it('moves a match a profile gets later, and never one the user took out of «Scaduti», even marked by hand', async () => {
    const t = at + 6 * DAY;
    // Another profile gets a match on a posting closed days ago
    db.createMatch(closed.id, 'exp-d', 'q', null);
    db.db.prepare(`UPDATE matches SET status = 'scored', score = 70 WHERE job_id = ? AND profile_id = 'exp-d'`).run(closed.id);
    // Marked as expired by hand before its last day, then put back
    const byHand = seed('a-mano', { applyBy: day(at - DAY), states: [[P, 'expired']] });
    db.setUserState(byHand.id, P, 'new');
    const r = await run(t);
    assert.equal(stateOf(closed.id, 'exp-d'), 'expired');
    assert.equal(stateOf(closed.id), 'new');
    assert.equal(stateOf(byHand.id), 'new');
    assert.ok(!asked.includes('a-mano'));
    assert.equal(r.moved, 1);
  });

  it('lets a posting freehire refuses or answers oddly wait a day while the others go on, and stops when freehire is down', async () => {
    const t = at + 8 * DAY;
    answers.clear();
    answers.set('aperto', 'refused');
    answers.set('sparito', 'garbled');
    const r = await run(t);
    assert.ok(asked.includes('aperto') && asked.includes('sparito') && asked.length > 2);
    assert.deepEqual({ failed: r.failed, error: r.error, asked: r.asked }, { failed: 2, error: undefined, asked: asked.length - 2 });
    assert.equal(checkedAt('aperto'), iso(t));
    // freehire down: the run stops at the first, which waits a day so the next run starts with another
    const due = [...asked];
    for (const slug of due) answers.set(slug, 'down');
    const down = await run(t + DAY);
    assert.deepEqual({ asked: asked.length, failed: down.failed }, { asked: 1, failed: 1 });
    assert.match(down.error ?? '', /HTTP 503/);
    const first = asked[0];
    assert.equal(checkedAt(first!), iso(t + DAY));
    await run(t + DAY + 3_600_000);
    assert.equal(asked.length, 1);
    assert.notEqual(asked[0], first);
  });
});

describe('a posting published again after it closed', () => {
  it("is a new opening on freehire, which lists only open ones; another site's copy stays with the closed one", async () => {
    const same = { title: 'Cuoco/a', company: 'Trattoria Nord' };
    const listed = seed('jooble-cuoco', { ...same, source: 'jooble', states: [[P, 'saved']] });
    assert.equal(seed('cuoco', { ...same, states: [] }).duplicate_of, listed.id);
    answers.clear();
    answers.set('cuoco', { closed_at: iso(at) });
    await run(at + 15 * DAY);
    assert.equal(stateOf(listed.id), 'expired');
    // So do the ones freehire took from a site that only gathers others' postings, and one whose own last day is past
    for (const [slug, more] of [['jooble-cuoco-2', { source: 'jooble' }], ['cuoco-whatjobs', { via: 'whatjobs-it' }], ['cuoco-tardi', { applyBy: day(at - DAY) }]] as const) {
      assert.equal(seed(slug, { ...same, ...more, states: [] }).duplicate_of, listed.id, slug);
    }
    assert.equal(seed('cuoco-2', { ...same, states: [] }).duplicate_of, null);
  });
});

describe("the whole text of a posting stored with freehire's preview", () => {
  // Invented: a posting first seen with the ~1000-character preview its search used to send, still open
  const preview = `${'Studio Esempio cerca una persona per la segreteria. '.repeat(18)}Requisiti`;
  const whole = `${preview} completi: diploma, pacchetto Office.\nRAL 26.000 €, contratto a tempo indeterminato, sede a Borgonuovo.`;
  const stored = (slug: string, fullText: boolean, state: UserState = 'new') => {
    const job = db.upsertJob({
      source: 'freehire', sourceId: slug, title: 'Segretario/a', company: 'Studio Esempio', location: 'Borgonuovo (XX)',
      url: `https://example.com/${slug}`, description: preview, fullText,
    }).row;
    db.db.prepare('UPDATE jobs SET first_seen_at = ? WHERE id = ?').run(iso(at + 18 * DAY), job.id);
    db.createMatch(job.id, P, 'q', null);
    db.db.prepare(`UPDATE matches SET status = 'scored', score = 89, user_state = ? WHERE job_id = ? AND profile_id = ?`).run(state, job.id, P);
    return job.id;
  };
  const text = (id: string) => db.db.prepare('SELECT description, full_text FROM jobs WHERE id = ?').get(id) as { description: string; full_text: number };

  it('takes the whole text from the daily answer and goes back to the AI once; an already whole or closed one stays', async () => {
    answers.clear();
    const cut = stored('anteprima', false);
    const done = stored('gia-intero', true);
    const gone = stored('anteprima-chiusa', false, 'saved');
    for (const slug of ['anteprima', 'gia-intero']) answers.set(slug, { description: `<p>${whole}</p>`, company: 'Studio Esempio' });
    answers.set('anteprima-chiusa', { description: `<p>${whole}</p>`, closed_at: iso(at + 19 * DAY) });
    const r = await run(at + 20 * DAY);
    assert.equal(r.wholeText, 1);
    // As freehire wrote it, out of its HTML
    assert.ok(text(cut).description.endsWith('RAL 26.000 €, contratto a tempo indeterminato, sede a Borgonuovo.'));
    assert.equal(text(cut).full_text, 1);
    assert.equal(db.getMatch(cut, P)?.status, 'pending', 'scored again with the whole text');
    assert.equal(text(done).description, preview);
    assert.equal(db.getMatch(done, P)?.status, 'scored');
    assert.equal(text(gone).full_text, 0);
    // A day later the text is whole: nothing to take again
    assert.equal((await run(at + 21 * DAY + 3_600_000)).wholeText, 0);
  });
});

describe("ClicLavoro Veneto's offers", () => {
  // After the freehire story: its postings are asked about as before, with the answers it left
  const t = at + 10 * DAY;
  /** What an offer's page shows, by RIF: open unless listed */
  const pages = new Map<string, 'closed' | 'odd' | 'gone' | 'down' | 'paused'>();
  let read: string[] = [];
  const askOffer = async (rif: string): Promise<'open' | 'closed'> => {
    read.push(rif);
    const page = pages.get(rif);
    const url = `https://cpi-lavoratore.cliclavoroveneto.it/cpi/ricercaOfferte/show/${rif}`;
    if (page === 'odd') throw new UnexpectedPageError('pagina diversa');
    if (page === 'gone') throw new HttpError(404, url);
    if (page === 'down') throw new HttpError(500, url);
    if (page === 'paused') throw new SourcePausedError(t + DAY);
    return page ?? 'open';
  };
  const runOffers = (when: number) => {
    read = [];
    asked = [];
    return checkExpiry(when, ask, askOffer);
  };
  const checked = (rif: string) =>
    (db.db.prepare('SELECT open_checked_at AS t FROM jobs WHERE id = ?').get(`cliclavoro:${rif}`) as { t: string | null }).t;
  after(() => setSetting('option:cliclavoro.enabled', 'false'));

  const shut = seed('9001', { source: 'cliclavoro', foundDaysAgo: 3, states: [[P, 'new'], [Q, 'applied']] });
  const still = seed('9002', { source: 'cliclavoro', foundDaysAgo: 3, states: [[P, 'saved']] });
  // Found a day before the others: read after them (the newest first, among those read as long ago)
  const odd = seed('9003', { source: 'cliclavoro', foundDaysAgo: 4 });
  seed('9004', { source: 'cliclavoro', foundDaysAgo: 3, states: [[P, 'hidden']] });
  pages.set('9001', 'closed');
  pages.set('9003', 'odd');

  it('are not read while the source is off', async () => {
    const r = await runOffers(t);
    assert.deepEqual(read, []);
    assert.equal(r.cliclavoro, undefined);
  });

  it('are read once a day while still to decide on, and the ones the page says are closed go to «Scaduti»', async () => {
    setSetting('option:cliclavoro.enabled', 'true');
    const r = await runOffers(t + 3_600_000);
    assert.deepEqual(read.sort(), ['9001', '9002', '9003']);
    assert.deepEqual(r.cliclavoro, { asked: 2, closed: 1, failed: 1 });
    assert.equal(stateOf(shut.id), 'expired');
    assert.equal(db.getMatch(shut.id, P)?.closedAt, iso(t + 3_600_000));
    // An application keeps its state; an offer still open, or a page in another shape, concludes nothing
    assert.equal(stateOf(shut.id, Q), 'applied');
    assert.equal(stateOf(still.id), 'saved');
    assert.equal(stateOf(odd.id), 'new');
    assert.equal(checked('9003'), iso(t + 3_600_000));
    // Not again within the day
    await runOffers(t + 2 * 3_600_000);
    assert.deepEqual(read, []);
  });

  it('stop when the site pauses us or is down, and a refusal for one offer lets the next go', async () => {
    pages.set('9002', 'paused');
    const paused = await runOffers(t + DAY + 3_600_000);
    assert.deepEqual(read, ['9002']);
    assert.deepEqual({ ...paused.cliclavoro, error: undefined }, { asked: 0, closed: 0, failed: 0, error: undefined });
    assert.match(paused.cliclavoro?.error ?? '', /paused until/);
    // Paused: not marked as read, so first in line next time
    assert.equal(checked('9002'), iso(t + 3_600_000));
    // One offer refused (404): the next is read; the site down (500): the rest waits
    pages.set('9002', 'gone');
    pages.set('9003', 'down');
    const r = await runOffers(t + DAY + 2 * 3_600_000);
    assert.deepEqual(read, ['9002', '9003']);
    assert.deepEqual({ ...r.cliclavoro, error: undefined }, { asked: 0, closed: 0, failed: 2, error: undefined });
    assert.match(r.cliclavoro?.error ?? '', /HTTP 500/);
    assert.equal(stateOf(still.id), 'saved');
  });
});

describe("freehire's answer for one posting", () => {
  it('sends only the slug, with the project User-Agent, and reads a posting no longer shown as none', async () => {
    const { freehireJob } = await import('../src/sources/freehire.ts');
    const realFetch = globalThis.fetch;
    const calls: { url: string; ua: string | null }[] = [];
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), ua: new Headers(init?.headers).get('User-Agent') });
      return String(url).endsWith('/sparito')
        ? new Response('{"title":"Not Found","status":404}', { status: 404 })
        : Response.json({ data: { public_slug: 'chiuso', title: 'Annuncio', closed_at: '2026-12-01T08:00:00Z' } });
    }) as typeof fetch;
    try {
      assert.equal((await freehireJob('chiuso'))?.closed_at, '2026-12-01T08:00:00Z');
      assert.equal(await freehireJob('sparito'), undefined);
    } finally {
      globalThis.fetch = realFetch;
    }
    assert.deepEqual(calls.map((c) => c.url), ['https://freehire.me/api/v1/jobs/chiuso', 'https://freehire.me/api/v1/jobs/sparito']);
    for (const c of calls) assert.match(c.ua ?? '', /^job-radar\/\S+ \(\+https:\/\/github\.com\/m-bonanno\/job-radar\)$/);
  });
});
