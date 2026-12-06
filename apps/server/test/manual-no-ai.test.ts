import assert from 'node:assert/strict';
import dnsPromises from 'node:dns/promises';
import http, { createServer, type IncomingHttpHeaders, type RequestOptions } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it, mock } from 'node:test';
import type { Match } from '../../../shared/types.ts';

// «Aggiungi un annuncio» for a profile with no AI at all (#229): nothing installed on this computer (the scratch
// models folder is empty) and no AI on the internet chosen. A link is read with its page's own data; pasted text
// needs an AI. No request leaves: fetch fails, the map is off, and the "public" pages below are served on this
// computer (the name lookups and the connection are redirected here, past safeFetch's checks).
process.env.PORT = '4317';
process.env.NOMINATIM_ENABLED = 'false';
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown) => {
  throw new Error(`no network in tests: ${String(url)}`);
}) as typeof fetch;

/** The pages of the fake job site, by path */
const PAGES: Record<string, string> = {
  '/annunci/segretario-1': `<html><head><title>Lavora con noi</title><script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org', '@type': 'JobPosting', title: 'Segretario/a di studio', datePosted: '2026-12-01',
    hiringOrganization: { '@type': 'Organization', name: 'Studio Verdi Associati' },
    jobLocation: { '@type': 'Place', address: { addressLocality: 'Rho' } }, employmentType: 'PART_TIME',
    description: '<p>Accoglienza clienti, agenda e telefono. Part-time al mattino.</p>',
  })}</script></head><body><h1>Lavora con noi</h1></body></html>`,
  '/benvenuti': '<html><body><p>Benvenuti nel nostro sito.</p></body></html>',
};
/** What the fake site was asked: path and User-Agent */
const served: { path: string; agent: string | undefined }[] = [];
const site = createServer((req, res) => {
  served.push({ path: req.url ?? '', agent: (req.headers as IncomingHttpHeaders)['user-agent'] });
  const page = PAGES[req.url ?? ''];
  res.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
  res.end(page ?? 'Non trovato');
});
await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
const port = (site.address() as AddressInfo).port;
const realRequest = http.request;

before(() => {
  // offerte.example looks public to safeFetch, and its connection comes to the fake site
  mock.method(dnsPromises, 'lookup', async () => [{ address: '93.184.216.34', family: 4 }]);
  mock.method(http, 'request', (url: URL, options: RequestOptions, callback: (res: http.IncomingMessage) => void) =>
    realRequest({ host: '127.0.0.1', port, path: url.pathname + url.search, headers: options.headers, signal: options.signal }, callback));
  syncBuiltinESMExports();
});

const { buildApp } = await import('../src/app.ts');
const { saveProfile, validateProfile } = await import('../src/profiles.ts');
const { db, saveProfileAi, savePlace } = await import('../src/db.ts');
const { normalize } = await import('../src/text.ts');
const { aiSetup } = await import('../src/models.ts');
const { pageReport } = await import('../src/manual.ts');

const app = await buildApp();
await app.ready();
after(async () => {
  mock.restoreAll();
  syncBuiltinESMExports();
  await app.close();
  site.close();
  globalThis.fetch = realFetch;
});

/** A profile living in the centre of Milano */
function profile(id: string) {
  const p = validateProfile({
    id, name: 'Alex', location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 20, allowedPlaces: ['Rho'], allowRemote: false },
    tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: [], shiftsOk: false,
    exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: false, minScore: 75 },
    home: { address: 'Piazza del Duomo, Milano', lat: 45.4642, lon: 9.19 },
  }, id);
  if (typeof p === 'string') throw new Error(p);
  saveProfile(p);
}

const add = (profileId: string, body: { text: string; url: string }) => app.inject({
  method: 'POST', url: `/api/profiles/${profileId}/jobs`, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' }, payload: body,
});

const distanceOf = (jobId: string, profileId: string) => (db.prepare(
  'SELECT distance_km AS km FROM matches WHERE job_id = ? AND profile_id = ?',
).get(jobId, profileId) as { km: number | null } | undefined)?.km ?? null;

/** The distance is worked out after the answer, in the background */
async function settled(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 20));
}

describe('«Aggiungi un annuncio» without any AI', () => {
  profile('senza-ai');
  savePlace(normalize('Rho'), { lat: 45.5287, lon: 9.0406 });

  it('adds a posting from its link with the page\'s own data, and says what the page did not say', async () => {
    assert.equal(await aiSetup(), 'no-model', 'no model in the scratch folder');
    served.length = 0;
    const res = await add('senza-ai', { text: '', url: 'http://offerte.example/annunci/segretario-1' });
    assert.equal(res.statusCode, 200, res.body);
    const { match, notes } = res.json() as { match: Match; notes: string[] };
    assert.equal(match.source, 'manual');
    assert.equal(match.title, 'Segretario/a di studio');
    assert.equal(match.company, 'Studio Verdi Associati');
    assert.equal(match.location, 'Rho');
    assert.equal(match.contract, 'Part-time');
    assert.equal(match.status, 'pending');
    assert.equal(match.score, null);
    assert.deepEqual(notes, [
      "Senza AI uso solo i dati della pagina: ho letto il titolo, l'azienda, il luogo, la descrizione e il contratto.",
      'La pagina non dice lo stipendio.',
    ]);
    // One read of the page the user chose, saying who we are
    assert.deepEqual(served.map((s) => s.path), ['/annunci/segretario-1']);
    const agent = served[0]!.agent ?? '';
    assert.ok(agent.startsWith('job-radar/') && agent.includes('(+https://github.com/m-bonanno/job-radar'), agent);
    // Its distance from home from what is stored, as for the postings a search finds
    await settled(() => distanceOf(match.jobId, 'senza-ai') !== null);
    const km = distanceOf(match.jobId, 'senza-ai');
    assert.ok(km !== null && km > 12 && km < 15, `about 13.5 km from the Duomo to Rho, got ${km}`);
  });

  it('keeps the pasted text as the description only when the page has none of its own', async () => {
    const res = await add('senza-ai', { text: 'Segretario/a, Rho: agenda e telefono, al mattino.', url: 'http://offerte.example/annunci/segretario-1' });
    assert.equal(res.statusCode, 200, res.body);
    const { notes } = res.json() as { notes: string[] };
    assert.ok(notes.includes('Senza AI non leggo il testo che hai incollato: la descrizione è quella della pagina.'), notes.join(' | '));
  });

  it('asks for a link when only the text is pasted: reading it needs an AI', async () => {
    served.length = 0;
    const res = await add('senza-ai', { text: 'Cercasi segretario/a per studio a Rho, tempo pieno, contratto a tempo indeterminato.', url: '' });
    assert.equal(res.statusCode, 400);
    assert.match((res.json() as { error: string }).error, /^Senza AI posso aggiungere un annuncio solo dal suo link: .*solo un'AI\.$/);
    assert.equal(served.length, 0);
  });

  it('says plainly when the page gives no posting, and asks for another link', async () => {
    const res = await add('senza-ai', { text: '', url: 'http://offerte.example/benvenuti' });
    assert.equal(res.statusCode, 400);
    assert.match((res.json() as { error: string }).error, /^Da questa pagina non riesco a leggere l'annuncio senza AI: prova con il link/);
    const missing = await add('senza-ai', { text: '', url: 'http://offerte.example/chiuso' });
    assert.equal(missing.statusCode, 400);
    assert.match((missing.json() as { error: string }).error, /^Il sito \(offerte\.example\) non si lascia leggere in automatico: prova con il link/);
  });

  it('never reads a LinkedIn, Jooble, freehire or Adzuna link', async () => {
    served.length = 0;
    for (const url of ['https://www.linkedin.com/jobs/view/123', 'https://it.jooble.org/desc/456', 'https://freehire.me/j/789?src=api',
      'https://www.adzuna.it/land/ad/321']) {
      const res = await add('senza-ai', { text: '', url });
      assert.equal(res.statusCode, 400, url);
      assert.match((res.json() as { error: string }).error, /^Le pagine di LinkedIn, Jooble, freehire e Adzuna non si leggono in automatico/);
    }
    assert.equal(served.length, 0);
  });
});

describe('«Aggiungi un annuncio» with an AI that is only down', () => {
  it('answers 503 as before, reading nothing', async () => {
    profile('claude-in-pausa');
    // Claude chosen with the household's key, which isn't set: an AI that can't answer now, not a missing one
    saveProfileAi('claude-in-pausa', 'anthropic', 'claude-haiku-5-5', 'household');
    served.length = 0;
    const res = await add('claude-in-pausa', { text: '', url: 'http://offerte.example/annunci/segretario-1' });
    assert.equal(res.statusCode, 503);
    assert.match((res.json() as { error: string }).error, /Quale AI usa/);
    assert.equal(served.length, 0);
  });
});

describe('what a page read without an AI said', () => {
  it('names what it read and what it did not, and warns when the page has no posting data of its own', () => {
    assert.deepEqual(pageReport({
      title: 'Commesso/a', company: 'Negozio Prova', location: 'Arese', description: 'Vendita.', contract: 'Tempo pieno', salary: '1400 €/mese',
      structured: true,
    }), ["Senza AI uso solo i dati della pagina: ho letto il titolo, l'azienda, il luogo, la descrizione, il contratto e lo stipendio."]);
    assert.deepEqual(pageReport({ title: 'Commesso/a', description: 'Vendita in centro.', structured: false }), [
      'Senza AI uso solo i dati della pagina: ho letto il titolo e la descrizione.',
      "La pagina non dice l'azienda, il luogo, il contratto e lo stipendio.",
      "La pagina non ha i dati dell'annuncio in forma ordinata: titolo e testo sono quelli della pagina, controlla che siano giusti.",
    ]);
  });
});
