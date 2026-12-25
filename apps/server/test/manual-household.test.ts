import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import type { Match, Person, Profile } from '../../../shared/types.ts';
import type { RawJob, Source } from '../src/types.ts';

// «Aggiungi un annuncio» with several people at home (AUTH_MODE=household): the text one of them pastes can be a private
// message, so the others, whose searches find the same opening, never read it. No request leaves: the AI is a stand-in.
process.env.PORT = '4317';
process.env.AUTH_MODE = 'household';
process.env.NOMINATIM_ENABLED = 'false';
process.env.LLM_BASE_URL = 'http://127.0.0.1:8080/v1';
process.env.LLM_MODEL = 'prova';
const realFetch = globalThis.fetch;
/** The posting the stand-in AI reads in the pasted text */
let read = {};
globalThis.fetch = (async (url: unknown) => {
  const answers: Record<string, unknown> = {
    '/health': {}, '/v1/models': { data: [] }, '/v1/chat/completions': { choices: [{ message: { content: JSON.stringify(read) }, finish_reason: 'stop' }] },
  };
  const { host, pathname } = new URL(String(url));
  if (host !== '127.0.0.1:8080' || !answers[pathname]) throw new Error(`no network in tests: ${String(url)}`);
  return new Response(JSON.stringify(answers[pathname]));
}) as typeof fetch;

const { buildApp } = await import('../src/app.ts');
const { checkExpiry } = await import('../src/expiry.ts');
const { pollSource } = await import('../src/pipeline.ts');
const { createMatch, upsertJob } = await import('../src/db.ts');
const app = await buildApp();
await app.ready();
after(async () => {
  await app.close();
  globalThis.fetch = realFetch;
});

function call(method: 'GET' | 'POST', url: string, cookie: string, body?: object) {
  return app.inject({ method, url, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317', cookie }, ...(body && { payload: body }) });
}
const cookieOf = (r: { headers: Record<string, unknown> }) => String(r.headers['set-cookie'] ?? '').split(';')[0]!;
const [bea, cris] = [{ cookie: '', profile: '' }, { cookie: '', profile: '' }];
before(async () => {
  const admin = cookieOf(await call('POST', '/api/auth/first-user', '', { name: 'Alex Prova' }));
  for (const [who, name] of [[bea, 'Bea Prova'], [cris, 'Cris Prova']] as const) {
    const { id } = (await call('POST', '/api/users', admin, { name, role: 'member' })).json<Person>();
    who.cookie = cookieOf(await call('POST', '/api/auth/sign-in', '', { userId: id }));
    who.profile = (await call('POST', '/api/profiles', who.cookie, { name, town: 'Rho', queries: ['segretario'] })).json<Profile>().id;
  }
});

/** The postings of a person with this title, opened */
async function cards(who: typeof bea, title: string): Promise<Match[]> {
  const { matches } = (await call('GET', `/api/matches?profile=${who.profile}`, who.cookie)).json<{ matches: Match[] }>();
  return Promise.all(matches.filter((m) => m.title === title)
    .map(async (m) => (await call('GET', `/api/matches/${who.profile}/${encodeURIComponent(m.jobId)}`, who.cookie)).json<Match>()));
}
const found = (n: number, title: string): RawJob => ({
  source: 'jooble', sourceId: `${n}`, title, company: 'Studio Verdi', location: 'Rho', description: 'Studio Verdi cerca...', url: `https://example.com/${n}`,
});
const search = (...jobs: RawJob[]) => pollSource({ id: 'jooble', enabled: () => true, pollMinutes: () => 60, search: async () => jobs } satisfies Source);
const message = (title: string) => `Ciao Bea, non dirlo ancora a casa. ${title}: ${'una persona per telefono, agenda e fatture, '.repeat(8)}ciao`;
async function paste(who: typeof bea, title: string, body: { text: string; url: string }): Promise<string[]> {
  read = { title, company: 'Studio Verdi', location: 'Rho', contract: null, salary: null, checks: [] };
  const r = await call('POST', `/api/profiles/${who.profile}/jobs`, who.cookie, body);
  assert.equal(r.statusCode, 200, r.body);
  return r.json<{ notes: string[] }>().notes;
}

describe('a posting added by hand, with several people at home', () => {
  it('found later by someone else\'s search: they get the source\'s copy, with its link; who added it keeps one card', async () => {
    await paste(bea, 'Segretario/a', { text: message('Segretario/a'), url: '' });
    await search(found(1, 'Segretario/a'));
    assert.deepEqual((await cards(cris, 'Segretario/a')).map((m) => [m.source, m.url, m.description]), [['jooble', 'https://example.com/1', 'Studio Verdi cerca...']]);
    assert.deepEqual((await cards(bea, 'Segretario/a')).map((m) => [m.source, m.description]), [['manual', message('Segretario/a')]]);
  });

  it('found by several sites: one card for the others too, and it goes to «Scaduti» with the one of who added it', async () => {
    await paste(bea, 'Receptionist', { text: message('Receptionist'), url: '' });
    await search(found(10, 'Receptionist'), found(11, 'Receptionist'), { ...found(12, 'Receptionist'), source: 'freehire' });
    const states = async () => (await Promise.all([bea, cris].map((who) => cards(who, 'Receptionist')))).map((list) => list.map((m) => m.userState));
    assert.deepEqual(await states(), [['new'], ['new']]);
    const later = Date.now() + 2 * 86_400_000;
    const closed = { public_slug: '12', title: 'Receptionist', closed_at: new Date(later - 3_600_000).toISOString() };
    assert.equal((await checkExpiry(later, async () => closed)).moved, 2);
  });

  it('found before by someone else\'s search: their text stays the source\'s, who added it reads the whole one', async () => {
    await search(found(2, 'Impiegato/a'));
    await paste(bea, 'Impiegato/a', { text: message('Impiegato/a'), url: '' });
    assert.deepEqual((await cards(cris, 'Impiegato/a')).map((m) => m.description), ['Studio Verdi cerca...']);
    assert.ok((await cards(bea, 'Impiegato/a')).some((m) => m.description === message('Impiegato/a')));
  });

  it('found before by their own search: it is a card apart, and they are told', async () => {
    await search(found(20, 'Magazziniere/a'));
    assert.match((await paste(cris, 'Magazziniere/a', { text: message('Magazziniere/a'), url: '' })).join(' '), /Lo avevi già nella lista/);
  });

  it('the same one, or the same link, added by two people: each reads what they pasted, also once a site has it', async () => {
    // The link is refused: a page on this computer is never read
    for (const [title, url] of [['Archivista', 'http://127.0.0.1/annuncio'], ['Centralinista', '']] as const) {
      const text = `Studio Verdi cerca: ${title} per il suo studio di Rho.`;
      await paste(bea, title, { text: message(title), url });
      await paste(cris, title, { text, url });
      await search(found(title.length + 30, title));
      assert.deepEqual((await cards(cris, title)).map((m) => m.description), [text]);
    }
  });

  it('a link added before there was sign-in, and added again, keeps its card', async () => {
    const url = 'http://127.0.0.1/vecchio';
    const { row } = upsertJob({
      source: 'manual', sourceId: createHash('sha1').update(url).digest('hex').slice(0, 16), title: 'Custode', company: 'Studio Verdi', location: 'Rho',
      description: message('Custode'), url,
    });
    createMatch(row.id, bea.profile, 'aggiunto a mano', null);
    await paste(bea, 'Custode', { text: message('Custode'), url });
    assert.deepEqual((await cards(bea, 'Custode')).map((m) => m.jobId), [row.id]);
    await paste(cris, 'Custode', { text: 'Studio Verdi cerca un/a custode per il suo studio di Rho.', url });
    assert.deepEqual((await cards(cris, 'Custode')).map((m) => m.jobId === row.id), [false]);
  });
});
