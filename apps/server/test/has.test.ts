import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import type { Profile } from '../../../shared/types.ts';

// «Cosa hai» (#265): what the CV suggests (fixed rules, no AI, never ticked by itself) and what the scoring prompt
// says once the person ticked it. An invented CV only.

const { buildApp } = await import('../src/app.ts');
const { addCv, createProfile } = await import('../src/profiles.ts');
const { hasLine } = await import('../src/scorer.ts');
const { makePdf } = await import('./pdfs.ts');

const app = await buildApp();
await app.ready();
after(() => app.close());

const get = (url: string) => app.inject({ method: 'GET', url, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' } });

describe('cosa hai', () => {
  it('«Suggerisci dal CV» finds the licences and certificates the CV names, not the availability', async () => {
    const created = createProfile({ name: 'Alex Prova', town: 'Borgo Inventato', queries: ['magazziniere'] });
    assert.ok(typeof created !== 'string', String(created));
    const cv = makePdf([['Alex Prova', 'Patente B, automunito/a', 'Attestato HACCP 2024', 'Disponibile a turni e weekend']]);
    const p = addCv(created, { fileName: 'cv.pdf', data: Buffer.from(cv).toString('base64') });
    assert.ok(typeof p !== 'string', String(p));
    const res = await get(`/api/profiles/${p.id}/has-from-cv`);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { found: ['patente-b', 'haccp'] });
    assert.equal(p.has, undefined);
    assert.equal((await get('/api/profiles/nessuno/has-from-cv')).statusCode, 404);
  });

  it('the prompt says what was ticked and what wasn\'t, and nothing when «Cosa hai» was never filled in', () => {
    assert.equal(hasLine({}), '');
    const line = hasLine({ has: ['patente-ce', 'haccp'] } satisfies Pick<Profile, 'has'>);
    assert.match(line, /^Has \(ticked by the candidate, trust it over the CV\): Patente CE, Attestato HACCP\n/);
    assert.match(line, /Does NOT have or is NOT available for: Patente D, /);
    assert.doesNotMatch(line.split('\n')[1]!, /Patente B|Patente C\b/);
  });
});
