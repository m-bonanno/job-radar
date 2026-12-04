import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

// A CV's PDF read with pdf.js through unpdf (pdf.ts, in a thread of its own: pdfWorker.ts), with no program to install
// (#113). The PDFs are made by pdfs.ts: invented text, written in the PDF format by hand.

const { pdfText } = await import('../src/pdf.ts');
const { cvTextFromFile } = await import('../src/profiles.ts');
const { config } = await import('../src/config.ts');
const { makeBusyPdf, makeInflatePdf, makePdf, makeUnicodePdf } = await import('./pdfs.ts');
const { PDF_UNREADABLE } = await import('../src/pdf.ts');
const { cvChars } = await import('../src/profiles.ts');
const { cvTextOf } = await import('../src/db.ts');

const CV = makePdf([
  ['Alex Rossi', 'Segretario/a amministrativo/a', 'Città: Borgo Inventato', 'Esperienza: contabilità (fatture, prima nota)'],
  ['Lingue: inglese, francese', 'Patente B, automunito/a'],
]);

describe('reading a PDF', () => {
  it('gives its text in reading order, page after page, accents included', async () => {
    const text = await pdfText(CV);
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    assert.deepEqual(lines, [
      'Alex Rossi', 'Segretario/a amministrativo/a', 'Città: Borgo Inventato', 'Esperienza: contabilità (fatture, prima nota)',
      'Lingue: inglese, francese', 'Patente B, automunito/a',
    ]);
  });

  it('gives nothing for a page without text (a scanned CV), without failing', async () => {
    assert.equal((await pdfText(makePdf(['drawing']))).trim(), '');
  });

  it('refuses a file that isn\'t a PDF, or one cut short', async () => {
    await assert.rejects(pdfText(new Uint8Array(Buffer.from('%PDF-1.4 non è un vero PDF'))));
    await assert.rejects(pdfText(new Uint8Array(Buffer.from('<html>una pagina</html>'))));
    await assert.rejects(pdfText(CV.subarray(0, 200)));
    // The next one is read as usual
    assert.match(await pdfText(CV), /Borgo Inventato/);
  });

  it('reads the fonts CV editors use (two bytes a character, with a map to Unicode), apostrophes and euros included', async () => {
    const text = await pdfText(makeUnicodePdf(['Esperienza nell’ufficio acquisti', 'Stipendio: 1.300 € al mese', '«Città»: Borgo Inventato']));
    assert.deepEqual(text.split('\n').map((l) => l.trim()).filter(Boolean), [
      'Esperienza nell’ufficio acquisti', 'Stipendio: 1.300 € al mese', '«Città»: Borgo Inventato',
    ]);
  });

  it('keeps the pages it can read when one is damaged', async () => {
    const text = await pdfText(makePdf([['Alex Rossi', 'Segretario/a'], 'damaged', ['Lingue: inglese']]));
    assert.match(text, /^Alex Rossi\nSegretario\/a/);
  });

  it('reads the first 20 pages of a long PDF', async () => {
    const text = await pdfText(makePdf(Array.from({ length: 25 }, (_, i) => [`Pagina ${i + 1}`])));
    assert.match(text, /Pagina 20/);
    assert.doesNotMatch(text, /Pagina 21/);
  });

  it('stops a PDF made to keep it busy, while the server goes on answering', async () => {
    let ticks = 0;
    const tick = setInterval(() => ticks++, 20);
    try {
      const started = Date.now();
      await assert.rejects(pdfText(makeBusyPdf(7), { ms: 600 }), /not read within 0\.6 s/);
      assert.ok(Date.now() - started < 3000);
      assert.ok(ticks >= 10, `the event loop was blocked: ${ticks} ticks`);
    } finally {
      clearInterval(tick);
    }
  });

  it('stops a PDF that needs more memory than allowed: JavaScript\'s, and what pdf.js decodes outside it', async () => {
    const tooBig = (err: NodeJS.ErrnoException) => err.code === PDF_UNREADABLE && /needs more than 48 MB/.test(err.message);
    await assert.rejects(pdfText(makeBusyPdf(8), { ms: 60_000, mb: 48 }), tooBig);
    await assert.rejects(pdfText(makeInflatePdf(64), { ms: 60_000, mb: 48 }), tooBig);
    // A CV is read as usual with the same limit
    assert.match(await pdfText(CV, { mb: 48 }), /Borgo Inventato/);
  });

  it('says which failures come from the PDF itself', async () => {
    const fromPdf = (err: NodeJS.ErrnoException) => err.code === PDF_UNREADABLE;
    await assert.rejects(pdfText(new Uint8Array(Buffer.from('%PDF-1.4 non è un vero PDF'))), fromPdf);
    await assert.rejects(pdfText(makeBusyPdf(7), { ms: 300 }), fromPdf);
  });

  it('leaves the bytes it was given as they were', async () => {
    const copy = new Uint8Array(CV);
    await pdfText(CV);
    assert.deepEqual(CV, copy);
  });
});

describe('a CV\'s text', () => {
  it('is read from its PDF in private/, with no program to install', async () => {
    mkdirSync(resolve(config.privateDir, 'cv', 'p1'), { recursive: true });
    writeFileSync(resolve(config.privateDir, 'cv', 'p1', 'cv.pdf'), CV);
    assert.match(String(await cvTextFromFile('cv/p1/cv.pdf')), /^Alex Rossi\n[\s\S]*Patente B, automunito\/a/);
    assert.equal(await cvTextFromFile('cv/p1/missing.pdf'), undefined);
    assert.equal(await cvTextFromFile('../outside.pdf'), undefined);
  });

  it('is kept as no text when the PDF can\'t be read, so it isn\'t read again for every posting', async () => {
    writeFileSync(resolve(config.privateDir, 'cv', 'p1', 'broken.pdf'), '%PDF-1.4 non è un vero PDF');
    assert.equal(await cvChars('p1', 'cv/p1/broken.pdf'), 0);
    assert.equal(cvTextOf('p1', 'cv/p1/broken.pdf'), '');
  });
});
