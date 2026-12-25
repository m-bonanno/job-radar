import assert from 'node:assert/strict';
import { after, it } from 'node:test';
import type { AreaPlaces, Profile } from '../../../shared/types.ts';

// The zones around a profile's town with the maps off (NOMINATIM_ENABLED=false): nothing is asked of Overpass, not even
// for a town whose centre is still kept from when they were on. Every request is counted and fails.
process.env.PORT = '4317';
process.env.NOMINATIM_ENABLED = 'false';
const realFetch = globalThis.fetch;
const asked: string[] = [];
globalThis.fetch = (async (url: unknown) => {
  asked.push(String(url));
  throw new Error(`no network in tests: ${String(url)}`);
}) as typeof fetch;

const { buildApp } = await import('../src/app.ts');
const { savePlace } = await import('../src/db.ts');
const app = await buildApp();
await app.ready();
after(async () => {
  await app.close();
  globalThis.fetch = realFetch;
});

const call = (method: 'GET' | 'POST' | 'PUT', url: string, body?: object) =>
  app.inject({ method, url, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' }, ...(body && { payload: body }) });

it('with the maps off asks no zones of OpenStreetMap, and says why there are none', async () => {
  savePlace('rho', { lat: 45.5287, lon: 9.0406 });
  const { id } = (await call('POST', '/api/profiles', { name: 'Alex Prova', town: 'Rho', queries: ['segretario'] })).json<Profile>();
  const r = await call('GET', `/api/areas?profile=${id}`);
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(asked, []);
  assert.match(r.json<AreaPlaces>().note!, /mappe sono spente/);

  // Nor the home address, which waits for nothing
  const { profile } = (await call('GET', '/api/profiles')).json<{ id: string }[]>().map((p) => ({ profile: p }))[0]!;
  const saved = await call('PUT', `/api/profiles/${id}`, { ...profile, home: { address: 'Via Roma 1, Rho' } });
  assert.match(saved.json<{ homeWarning: string }>().homeWarning, /mappe sono spente/);
  assert.deepEqual(asked, []);
});
