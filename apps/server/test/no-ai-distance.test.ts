import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import type { RawJob, Source } from '../src/types.ts';

// The distance from home of the postings a profile with no AI at all gets (#225): nothing scores them, and scoring
// is what works the distance out otherwise. No request leaves: fetch fails, the map is off and the town is known.
process.env.PORT = '4317';
process.env.NOMINATIM_ENABLED = 'false';
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown) => {
  throw new Error(`no network in tests: ${String(url)}`);
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

const { pollSource } = await import('../src/pipeline.ts');
const { saveProfile, validateProfile } = await import('../src/profiles.ts');
const { db, saveProfileAi, savePlace } = await import('../src/db.ts');
const { normalize } = await import('../src/text.ts');
const { aiSetup } = await import('../src/models.ts');

/** A profile living in the centre of Milano, with its rules accepting Rho and Arese */
function profile(id: string) {
  const p = validateProfile({
    id, name: 'Alex', location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 20, allowedPlaces: ['Rho', 'Arese'], allowRemote: false },
    tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: [], shiftsOk: false,
    exclude: { keywords: ['provvigion*'] }, languages: '', notes: '', cvFiles: [], notify: { telegram: false, minScore: 75 },
    home: { address: 'Piazza del Duomo, Milano', lat: 45.4642, lon: 9.19 },
  }, id);
  if (typeof p === 'string') throw new Error(p);
  saveProfile(p);
}

const posting = (sourceId: string, title: string, location: string): RawJob => ({
  source: 'jooble', sourceId, title, company: 'Studio Prova', location, url: `https://example.com/${sourceId}`,
  description: `${title} a ${location}, tempo pieno.`,
});

const source: Source = {
  id: 'jooble', enabled: () => true, pollMinutes: () => 60,
  search: async () => [posting('rho-1', 'Segretario/a', 'Rho'), posting('arese-1', 'Segretario/a a provvigione', 'Arese')],
};

const distanceOf = (sourceId: string, profileId: string) => (db.prepare(
  `SELECT m.distance_km AS km, m.status FROM matches m JOIN jobs j ON j.id = m.job_id WHERE j.source_id = ? AND m.profile_id = ?`,
).get(sourceId, profileId) as { km: number | null; status: string } | undefined);

/** The distances are worked out after the search, in the background */
async function settled(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 20));
}

describe('a search for a profile with no AI', () => {
  it('works out the distance of its new postings that pass the rules, and leaves the others to scoring', async () => {
    assert.equal(await aiSetup(), 'no-model', 'no model in the scratch folder');
    profile('senza-ai');
    profile('con-claude');
    // Claude chosen: its postings get their distance when they are scored
    saveProfileAi('con-claude', 'anthropic', 'claude-haiku-5-5', 'household');
    savePlace(normalize('Rho'), { lat: 45.5287, lon: 9.0406 });

    await pollSource(source);
    await settled(() => distanceOf('rho-1', 'senza-ai')?.km != null);

    const near = distanceOf('rho-1', 'senza-ai');
    assert.equal(near?.status, 'pending');
    assert.ok(near?.km !== null && near!.km > 12 && near!.km < 15, `about 13.5 km from the Duomo to Rho, got ${near?.km}`);
    assert.equal(distanceOf('rho-1', 'con-claude')?.km, null);
    // Rejected by the profile's words: not shown in «Da vedere», nothing to work out
    assert.equal(distanceOf('arese-1', 'senza-ai')?.status, 'filtered');
    assert.equal(distanceOf('arese-1', 'senza-ai')?.km, null);
  });
});
