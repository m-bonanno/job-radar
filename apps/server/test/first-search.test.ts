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
});
