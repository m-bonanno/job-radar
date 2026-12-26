import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { cleanCv, emptyCv } from '../../../shared/cv.ts';
import type { CvDoc } from '../../../shared/types.ts';
import { afterSave, cvChanged, moved, newExperience, shownCv, writtenSince } from '../src/lib/cvForm.ts';

// «Il tuo CV» (#264): the form's helpers (lib/cvForm.ts) and the sheet in its two templates, rendered to HTML
// (tsx-loader.ts). Invented data only.
register('./tsx-loader.ts', import.meta.url);

const doc = (over: Partial<CvDoc> = {}): CvDoc => cleanCv({
  ...emptyCv('Alex Prova'), headline: 'Segretario/a', town: 'Borgo Inventato (XX)', email: 'alex@example.com',
  experiences: [
    { id: 'a', role: 'Segretario/a', employer: 'Studio Prova', from: '2021', to: 'oggi', points: ['Agenda', { text: 'Fotocopie', hidden: true }] },
    { id: 'b', role: 'Barista', employer: 'Bar Prova', hidden: true },
  ],
  languages: [{ name: 'Inglese', level: 'B1' }], certificates: ['Patente B'], ...over,
});

async function render(d: CvDoc, photo?: string | null) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { CvPreview } = await import('../src/components/CvPreview.tsx') as typeof import('../src/components/CvPreview.tsx');
  return load(renderToStaticMarkup(createElement(CvPreview, { doc: d, photo })));
}

describe('il tuo CV', () => {
  it('leaves out of the sheet what is hidden, without deleting it', () => {
    const shown = shownCv(doc());
    assert.deepEqual(shown.experiences.map((e) => e.id), ['a']);
    assert.deepEqual(shown.experiences[0]!.points.map((p) => p.text), ['Agenda']);
    assert.equal(doc().experiences.length, 2);
  });

  it('new entries get a free id, entries move, and a change is seen', () => {
    // Never one a deleted job had, or its pay in «La mia carriera» would pass to this one
    assert.match(newExperience(doc({ experiences: [{ id: 'exp-3', role: 'x' }] as never })).id, /^exp-[a-z0-9]{6}$/);
    assert.deepEqual(moved(['a', 'b', 'c'], 0, 1), ['b', 'a', 'c']);
    assert.deepEqual(moved(['a', 'b'], 0, -1), ['a', 'b']);
    assert.equal(cvChanged(doc(), { ...doc(), updatedAt: 'later' }), false);
    assert.equal(cvChanged(doc(), doc({ headline: 'Receptionist' })), true);
  });

  it('written by hand while the AI reads the CV is not replaced by its answer; a form not touched is', () => {
    const begun = emptyCv('Alex Prova');
    assert.equal(writtenSince(null, null, 'Alex Prova'), false);
    assert.equal(writtenSince(begun, null, 'Alex Prova'), false, '«Comincia da zero», then nothing');
    assert.equal(writtenSince({ ...begun, headline: 'Segretario/a' }, null, 'Alex Prova'), true);
    assert.equal(writtenSince(doc(), doc(), 'Alex Prova'), false);
    assert.equal(writtenSince(doc({ headline: 'Receptionist' }), doc(), 'Alex Prova'), true);
    assert.equal(writtenSince(doc({ accent: 'grey', photo: true }), doc(), 'Alex Prova'), false, 'a look picked is not written');
    assert.equal(writtenSince(doc(), { ...doc(), headline: 'Segretario/a ' }, 'Alex Prova'), false, 'nor a space a save took off');
  });

  it('written while a save is on its way stays, and goes on from that save', () => {
    const sent = doc();
    const saved = doc({ updatedAt: '2026-12-25' });
    assert.equal(afterSave(sent, sent, saved), saved);
    const later = afterSave(doc({ headline: 'Receptionist' }), sent, saved);
    assert.deepEqual([later.headline, later.updatedAt], ['Receptionist', '2026-12-25']);
  });

  it('one column: name, contacts, the sections in Italian, the GDPR sentence', async () => {
    const $ = await render(doc());
    assert.equal($('.cv-page.is-single h1').text(), 'Alex Prova');
    assert.equal($('.cv-contacts').text(), 'Borgo Inventato (XX) · alex@example.com');
    assert.deepEqual($('h2').map((_, e) => $(e).text()).get(), ['Esperienze di lavoro', 'Lingue', 'Patenti e attestati']);
    assert.ok(!$.text().includes('Barista') && !$.text().includes('Fotocopie'));
    assert.match($('.cv-consent').text(), /2016\/679/);
  });

  it('a side column with contacts, languages and licences; headings in English when chosen', async () => {
    const $ = await render(doc({ template: 'sidebar', lang: 'en', consent: false, accent: 'plum' }));
    assert.deepEqual($('.cv-side h2').map((_, e) => $(e).text()).get(), ['Contacts', 'Languages', 'Licences and certificates']);
    assert.equal($('.cv-main h2').text(), 'Work experience');
    assert.match($('.cv-page').attr('style') ?? '', /--cv-accent:#6b2f5e/);
    assert.equal($('.cv-consent').length, 0);
  });

  it('has the photo only when asked for and there is one: beside the name, or on top of the side column (#337)', async () => {
    const photo = 'data:image/jpeg;base64,AAAA';
    for (const lang of ['it', 'en'] as const) {
      for (const [template, place] of [['single', '.cv-head'], ['sidebar', '.cv-side']] as const) {
        const $ = await render(doc({ template, lang, photo: true }), photo);
        assert.equal($(`${place} > img.cv-photo`).attr('src'), photo, `${template} ${lang}`);
        assert.equal($('img').length, 1);
        assert.equal($('img').attr('alt'), '', 'the name is beside it');
        assert.equal((await render(doc({ template, lang, photo: true }), null))('img').length, 0);
        assert.equal((await render(doc({ template, lang }), photo))('img').length, 0);
      }
    }
  });
});
