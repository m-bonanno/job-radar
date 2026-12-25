import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import type { Profile } from '../../../shared/types.ts';
import type { Source } from '../src/types.ts';

// A new install's first search (#159): a source's run with no profile yet isn't a run, so the first profile's search
// isn't put off by a whole interval; a new profile gets its search at once only in the running server (pollForNewProfile).
// No request leaves: fetch is counted and fails.
process.env.PORT = '4317';
const realFetch = globalThis.fetch;
const asked: string[] = [];
globalThis.fetch = (async (url: unknown) => {
  asked.push(String(url));
  throw new Error(`no network in tests: ${String(url)}`);
}) as typeof fetch;

const { buildApp } = await import('../src/app.ts');
const { pollForNewProfile, pollSource } = await import('../src/pipeline.ts');
const { db } = await import('../src/db.ts');
const { deleteProfile, listProfiles, saveProfile } = await import('../src/profiles.ts');
const { adzunaMinMinutes } = await import('../src/sources/adzuna.ts');
const { freehire } = await import('../src/sources/freehire.ts');
const { SourcePausedError } = await import('../src/sources/http.ts');
const { sourceStatuses } = await import('../src/db/sources.ts');

const app = await buildApp();
await app.ready();
after(async () => {
  await app.close();
  globalThis.fetch = realFetch;
});

const call = (method: 'POST', url: string, body: unknown) => app.inject({
  method, url, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' }, payload: body as object,
});

/** A source that answers nothing and counts its searches */
function fakeSource(): Source & { searched: string[] } {
  const searched: string[] = [];
  return {
    id: 'jooble', searched, enabled: () => true, pollMinutes: () => 60,
    search: async (query: string) => {
      searched.push(query);
      return [];
    },
  };
}
const runOf = (id: string) => sourceStatuses().find((r) => r.source === id);

describe('the first search', () => {
  it('records no run while there is no profile to search for', async () => {
    const source = fakeSource();
    await pollSource(source);
    assert.deepEqual(source.searched, []);
    assert.equal(runOf('jooble'), undefined);
  });

  it('starts no search from a new profile without the background loops, as in the tests', async () => {
    const r = await call('POST', '/api/profiles', { name: 'Alex Prova', town: 'Rho', queries: ['segreteria'] });
    assert.equal(r.statusCode, 200);
    assert.equal(r.json<Profile>().name, 'Alex Prova');
    pollForNewProfile();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(asked, []);
  });

  it('searches and records the run once a profile exists', async () => {
    const source = fakeSource();
    await pollSource(source);
    assert.ok(source.searched.includes('segreteria'));
    assert.ok(runOf('jooble')?.last_run_at);
  });

  it('is sent once for two profiles with the same words and town, but not where their places are asked for (freehire)', async () => {
    const [first] = listProfiles();
    const second = { ...first!, id: 'blu', name: 'Blu Prova', location: { ...first!.location, allowedPlaces: ['Rho', 'Pero'] } };
    saveProfile(second);
    const source = fakeSource();
    await pollSource(source);
    assert.deepEqual(source.searched, ['segreteria']);
    await pollSource({ ...source, places: freehire.places });
    assert.deepEqual(source.searched.slice(1), ['segreteria', 'segreteria']);
    deleteProfile(second);
  });

  it('sends after a run stopped by a limit the searches that one left out, then all of them again', async () => {
    const [profile] = listProfiles();
    const searching = (id: string, queries: string[]) => ({ ...profile!, id, tracks: [{ ...profile!.tracks[0]!, queries }] });
    saveProfile(searching(profile!.id, ['uno', 'due', 'tre']));
    // Shares a search of the first: gets its postings though the limit comes before its turn
    const second = searching('zoe', ['uno', 'quattro']);
    saveProfile(second);
    const source = fakeSource();
    let left = 0;
    const limited: Source = {
      ...source,
      search: async (query, p) => {
        if (left-- <= 0) throw new SourcePausedError(0, 'daily limit');
        await source.search(query, p);
        return [{ source: 'jooble', sourceId: query, title: `Lavoro ${query}`, url: `https://example.com/${query}` }];
      },
    };
    const run = (limit: number) => {
      left = limit;
      return pollSource(limited);
    };
    await run(2);
    assert.deepEqual(source.searched, ['uno', 'due']);
    assert.deepEqual(db.prepare(`SELECT job_id FROM matches WHERE profile_id = 'zoe'`).all().map((m) => m.job_id), ['jooble:uno']);
    await run(3);
    await run(1);
    assert.deepEqual(source.searched.slice(2), ['tre', 'quattro', 'uno']);
    deleteProfile(second);
  });

  it('asks Adzuna once a day at least, however many the searches', () => {
    const [profile] = listProfiles();
    const others = ['a', 'b', 'c', 'd'].map((id) => ({
      ...profile!, id, tracks: [{ ...profile!.tracks[0]!, queries: Array.from({ length: 30 }, (_, i) => `ricerca ${id}${i}`) }],
    }));
    others.forEach(saveProfile);
    assert.equal(adzunaMinMinutes(), 24 * 60);
    others.forEach((p) => deleteProfile(p));
  });

  it('writes nothing for a profile deleted while the site answered', async () => {
    const [profile] = listProfiles();
    saveProfile({ ...profile!, id: 'gone', tracks: [{ ...profile!.tracks[0]!, queries: ['altro'] }] });
    const matches = () => db.prepare(`SELECT count(*) AS n FROM matches WHERE profile_id = 'gone'`).get()!.n;
    const source: Source = { ...fakeSource(), search: async () => [{ source: 'jooble', sourceId: 'x1', title: 'Segretario/a', url: 'https://example.com/x1' }] };
    await pollSource(source);
    assert.equal(matches(), 1);
    db.prepare(`DELETE FROM matches WHERE profile_id = 'gone'`).run();
    await pollSource({
      ...source,
      search: async (query, p) => {
        if (p.id === 'gone') deleteProfile(p);
        return source.search(query, p);
      },
    });
    assert.equal(matches(), 0);
  });
});
