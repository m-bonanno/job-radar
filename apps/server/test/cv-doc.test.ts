import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { CV_LIMITS, cleanCv, cvInOrder, emptyCv } from '../../../shared/cv.ts';
import type { CvDoc } from '../../../shared/types.ts';
import { JPEG } from './jpeg.ts';

// «Il tuo CV» (#264): the fields checked and kept, filled by the profile's AI from the uploaded CV (a fake
// llama-server: no request leaves), and «CV per questo annuncio», where the AI only picks an order. Invented data.

const { buildApp } = await import('../src/app.ts');
const { addCv, createProfile } = await import('../src/profiles.ts');
const { cvDocFromCv, cvForJob } = await import('../src/cvDoc.ts');
const { cvDocOf, db, forgetProfileRows, photoOf, saveCvDoc, savePhoto } = await import('../src/db.ts');
const { makePdf } = await import('./pdfs.ts');
import type { JobRow } from '../src/db.ts';

const app = await buildApp();
await app.ready();
const realFetch = globalThis.fetch;
after(async () => {
  globalThis.fetch = realFetch;
  await app.close();
});

const call = (method: 'GET' | 'PUT', url: string, body?: unknown) => app.inject({
  method, url, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' }, ...(body !== undefined && { payload: body as object }),
});

function fakeLlm(content: unknown) {
  const asked: string[] = [];
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    if (String(url).endsWith('/api/version')) return new Response('', { status: 404 });
    asked.push(String(init?.body));
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }] }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  return asked;
}

const doc = (over: Partial<CvDoc> = {}): CvDoc => cleanCv({
  ...emptyCv('Alex Prova'),
  experiences: [
    { id: 'a', role: 'Commesso/a', employer: 'Negozio Prova', points: ['Cassa', 'Vetrine', 'Ordini ai fornitori'] },
    { id: 'b', role: 'Segretario/a', employer: 'Studio Prova', points: ['Agenda', 'Telefono'] },
  ],
  ...over,
});

describe('il tuo CV', () => {
  it('keeps what fits: trimmed, cut to its length, empty entries dropped, ids unique, the look known', () => {
    const c = cleanCv({
      name: '  Alex   Prova ', summary: 'x'.repeat(CV_LIMITS.summary + 50),
      experiences: [{ id: 'a', role: 'Barista', points: ['  Caffè  ', '', { text: 'Cassa', hidden: true }] }, { id: 'a', employer: 'Bar' }, {}],
      languages: [{ name: 'Inglese', level: 'B1' }, { level: 'C1' }], template: 'fancy', accent: 'pink', lang: 'de', consent: false,
    });
    assert.equal(c.name, 'Alex Prova');
    assert.equal(c.summary.length, CV_LIMITS.summary);
    assert.deepEqual(c.experiences.map((e) => e.id), ['a', 'exp-2']);
    assert.deepEqual(c.experiences[0]!.points, [{ text: 'Caffè' }, { text: 'Cassa', hidden: true }]);
    assert.deepEqual(c.languages, [{ name: 'Inglese', level: 'B1' }]);
    assert.deepEqual([c.template, c.accent, c.lang, c.consent], ['single', 'petrol', 'it', false]);
    assert.deepEqual(cleanCv('nonsense'), emptyCv());
  });

  it('per annuncio: only the order changes, the AI can\'t add, drop or rewrite anything', () => {
    const { doc: out, changes } = cvInOrder(doc(), { experiences: ['b', 'nuova', 'b'], points: { a: [2, 7, 'x'], b: [] } });
    assert.deepEqual(out.experiences.map((e) => e.id), ['b', 'a']);
    assert.deepEqual(out.experiences[1]!.points.map((p) => p.text), ['Ordini ai fornitori', 'Cassa', 'Vetrine']);
    assert.deepEqual(changes, [
      'Prima esperienza: «Segretario/a – Studio Prova».', 'In «Commesso/a – Negozio Prova», messo per primo: «Ordini ai fornitori».',
    ]);
    assert.deepEqual(cvInOrder(doc(), {}).changes, ["L'ordine va già bene per questo annuncio: niente da spostare."]);
  });

  it('the AI is asked only for an order, with the experiences as listed', async () => {
    const asked = fakeLlm({ experiences: ['b'], points: {} });
    const job = { id: 'j', title: 'Segretario/a', description: 'Agenda e telefono.' } as unknown as JobRow;
    const r = await cvForJob(doc(), job);
    assert.equal(r.doc.experiences[0]!.id, 'b');
    assert.match(asked[0]!, /You can only change the ORDER|ONLY change the ORDER/);
    assert.match(asked[0]!, /\[a\] Commesso\/a, Negozio Prova/);
  });

  it('the photo of a CV that shows it goes to no AI (#337)', async () => {
    const created = createProfile({ name: 'Alex Prova', town: 'Borgo Inventato', queries: ['segretario'] });
    assert.ok(typeof created !== 'string');
    savePhoto(created.id, JPEG);
    saveCvDoc(created.id, doc({ photo: true }));
    const asked = fakeLlm({ experiences: ['b'], points: {} });
    const { doc: made } = await cvForJob(cvDocOf(created.id)!, { id: 'j', title: 'Segretario/a', description: 'Agenda.' } as unknown as JobRow);
    assert.equal(made.photo, true, 'the page draws it');
    assert.equal(asked.length, 1);
    const picture = photoOf(created.id)!.split(',')[1]!.slice(0, 40);
    for (const text of [asked[0]!, JSON.stringify(made)]) assert.ok(!text.includes('data:image') && !text.includes(picture));
  });

  it('one saved before there were photos has none', () => {
    const created = createProfile({ name: 'Alex Prova', town: 'Borgo Inventato', queries: ['segretario'] });
    assert.ok(typeof created !== 'string');
    const { photo: _, ...old } = doc();
    saveCvDoc(created.id, old as CvDoc);
    assert.equal(cvDocOf(created.id)!.photo, false);
  });

  it('is filled by the profile\'s AI from the uploaded CV, keeping the look and the name', async () => {
    const created = createProfile({ name: 'Alex Prova', town: 'Borgo Inventato', queries: ['segretario'] });
    assert.ok(typeof created !== 'string');
    const p = addCv(created, { fileName: 'cv.pdf', data: Buffer.from(makePdf([['Alex Prova', 'Segretario/a presso Studio Prova']])).toString('base64') });
    assert.ok(typeof p !== 'string');
    const asked = fakeLlm({
      headline: 'Segretario/a', email: '', phone: '', town: 'Borgo Inventato', summary: '', availability: '',
      experiences: [{ role: 'Segretario/a', employer: 'Studio Prova', place: '', from: '2020', to: 'oggi', points: ['Agenda'] }],
      education: [], languages: [], certificates: ['Patente B'],
    });
    const filled = await cvDocFromCv(p, { ...emptyCv('Alex P.'), template: 'sidebar', accent: 'plum', photo: true });
    assert.match(asked[0]!, /Segretario\/a presso Studio Prova/);
    assert.equal(filled.name, 'Alex P.');
    assert.deepEqual([filled.template, filled.accent, filled.photo], ['sidebar', 'plum', true]);
    assert.equal(filled.experiences[0]!.points[0]!.text, 'Agenda');
    assert.deepEqual(filled.certificates, [{ text: 'Patente B' }]);
  });

  it('is saved and read through the API, and goes with the profile', async () => {
    const created = createProfile({ name: 'Bea Prova', town: 'Borgo Inventato', queries: ['commesso'] });
    assert.ok(typeof created !== 'string');
    assert.deepEqual((await call('GET', `/api/profiles/${created.id}/cv-doc`)).json(), { doc: null });
    const put = await call('PUT', `/api/profiles/${created.id}/cv-doc`, doc({ name: 'Bea Prova' }));
    assert.equal(put.statusCode, 200);
    const saved = (await call('GET', `/api/profiles/${created.id}/cv-doc`)).json().doc as CvDoc;
    assert.equal(saved.experiences.length, 2);
    assert.ok(saved.updatedAt);
    forgetProfileRows(db, created.id);
    assert.equal(cvDocOf(created.id), null);
    saveCvDoc(created.id, saved);
    assert.ok(cvDocOf(created.id));
  });
});
