import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { CV_LIMITS, cleanCv, cvInOrder, emptyCv } from '../../../shared/cv.ts';
import type { CvDoc } from '../../../shared/types.ts';
import { JPEG } from './jpeg.ts';

// «Il tuo CV» (#264): the fields checked and kept, filled by the profile's AI from the uploaded CV (a fake
// llama-server: no request leaves), and «CV per questo annuncio», where the AI only picks an order. Invented data.

const { buildApp } = await import('../src/app.ts');
const { config } = await import('../src/config.ts');
const { addCv, createProfile, cvText } = await import('../src/profiles.ts');
const { cvDocFromCv, cvForJob } = await import('../src/cvDoc.ts');
const { PlainError } = await import('../src/plainError.ts');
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
    const filled = await cvDocFromCv(p, { ...emptyCv('Alex P.'), template: 'sidebar', accent: 'plum', photo: true, updatedAt: '2026-12-01' });
    assert.match(asked[0]!, /Segretario\/a presso Studio Prova/);
    assert.equal(filled.name, 'Alex P.');
    assert.equal(filled.updatedAt, '2026-12-01', 'or saving it would be refused, as from an old page');
    assert.deepEqual([filled.template, filled.accent, filled.photo], ['sidebar', 'plum', true]);
    assert.equal(filled.experiences[0]!.points[0]!.text, 'Agenda');
    assert.deepEqual(filled.certificates, [{ text: 'Patente B' }]);
  });

  it('is what the AI reads when no uploaded CV gives any text, without the contacts and what isn\'t «Nel PDF»', async () => {
    const created = createProfile({ name: 'Alex Prova', town: 'Borgo Inventato', queries: ['segretario'] });
    assert.ok(typeof created !== 'string');
    assert.equal(await cvText(created), '');
    const written = doc({ headline: 'Segretario/a', phone: '333 0000000', certificates: [{ text: 'Attestato HACCP' }, { text: 'Patente C', hidden: true }] });
    saveCvDoc(created.id, { ...written, experiences: [written.experiences[1]!, { ...written.experiences[0]!, hidden: true }] });
    assert.equal(await cvText(created), 'Segretario/a\nSegretario/a, Studio Prova\n- Agenda\n- Telefono\nAttestato HACCP');
    // A scan has no text to fill the fields from: they are not filled from themselves
    const scan = addCv(created, { fileName: 'cv.pdf', data: Buffer.from(makePdf([[]])).toString('base64') });
    assert.ok(typeof scan !== 'string');
    assert.match(await cvText(scan), /Studio Prova/);
    await assert.rejects(cvDocFromCv(scan, cvDocOf(created.id)), /non ha testo leggibile/);
    // An uploaded CV with text comes first
    const p = addCv(scan, { fileName: 'cv2.pdf', data: Buffer.from(makePdf([['Barista al Bar Prova']])).toString('base64') });
    assert.ok(typeof p !== 'string');
    assert.equal(await cvText(p), 'Barista al Bar Prova');
  });

  it('says that a scanned CV has no text, and not that the AI failed: it isn\'t asked', async () => {
    const created = createProfile({ name: 'Alex Prova', town: 'Borgo Inventato', queries: ['segretario'] });
    assert.ok(typeof created !== 'string');
    const scan = addCv(created, { fileName: 'cv.pdf', data: Buffer.from(makePdf(['drawing'])).toString('base64') });
    assert.ok(typeof scan !== 'string');
    const asked = fakeLlm({});
    await assert.rejects(cvDocFromCv(scan, null), PlainError);
    assert.equal(asked.length, 0);
  });

  it('is saved and read through the API, and goes with the profile', async () => {
    const created = createProfile({ name: 'Bea Prova', town: 'Borgo Inventato', queries: ['commesso'] });
    assert.ok(typeof created !== 'string');
    assert.deepEqual((await call('GET', `/api/profiles/${created.id}/cv-doc`)).json(), { doc: null });
    const put = await call('PUT', `/api/profiles/${created.id}/cv-doc`, doc({ name: 'Bea Prova' }));
    assert.equal(put.statusCode, 200);
    assert.equal(put.json().read, true, 'no other CV to read');
    let saved = (await call('GET', `/api/profiles/${created.id}/cv-doc`)).json().doc as CvDoc;
    assert.equal(JSON.stringify(saved), JSON.stringify(put.json().doc), 'as the save answered, which the page compares it with');
    assert.equal(saved.experiences.length, 2);
    assert.ok(saved.updatedAt);
    // From a page opened before this one saved (another device), it is refused: it would take away what was added
    const old = await call('PUT', `/api/profiles/${created.id}/cv-doc`, doc({ name: 'Bea Prova', phone: '333 0000000' }));
    assert.equal(old.statusCode, 409);
    assert.match(old.json().error, /altro dispositivo\. Copia quello che hai scritto/);
    assert.deepEqual(cvDocOf(created.id), saved);
    // A scanned CV has nothing to read: this one still counts, until one with text is uploaded
    let profile = created;
    for (const [pdf, read] of [[makePdf(['drawing']), true], [makePdf([['Barista al Bar Prova']]), false]] as const) {
      const updated = addCv(profile, { fileName: 'cv.pdf', data: Buffer.from(pdf).toString('base64') });
      assert.ok(typeof updated !== 'string');
      profile = updated;
      const again = await call('PUT', `/api/profiles/${created.id}/cv-doc`, { ...saved, phone: '333 0000000' });
      assert.deepEqual([again.statusCode, again.json().read], [200, read]);
      saved = again.json().doc;
    }
    // One that can't be opened (a folder in its place) doesn't make the save fail
    const broken = addCv(profile, { fileName: 'cv2.pdf', data: Buffer.from(makePdf([['Barista']])).toString('base64') });
    assert.ok(typeof broken !== 'string');
    const path = resolve(config.privateDir, broken.cvFiles.at(-1)!);
    rmSync(path);
    mkdirSync(path);
    const kept = await call('PUT', `/api/profiles/${created.id}/cv-doc`, { ...saved, phone: '333 1111111' });
    assert.deepEqual([kept.statusCode, kept.json().read, cvDocOf(created.id)!.phone], [200, false, '333 1111111']);
    forgetProfileRows(db, created.id);
    assert.equal(cvDocOf(created.id), null);
    saveCvDoc(created.id, saved);
    assert.ok(cvDocOf(created.id));
  });
});
