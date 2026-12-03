import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { RATING_REASON_LABEL } from '../../../shared/rules.ts';
import type { Match, Taste } from '../src/api.ts';
import {
  chipsFor, draftOf, fromLines, isEmptyTaste, sameDraft, starsText, tasteStatus, toggleReason, toLines, withStars,
} from '../src/lib/rating.ts';
import { match } from './fixtures.ts';

// «Ti piace?» on the cards (stars, the chips of «Perché?», a note) and «Cosa ho imparato dai tuoi voti» in Profilo
register('./tsx-loader.ts', import.meta.url);

describe('the chips of «Perché?»', () => {
  it('turns a chip on and off, keeping the usual order', () => {
    assert.deepEqual(toggleReason([], 'near-home'), ['near-home']);
    assert.deepEqual(toggleReason(['near-home'], 'like-role'), ['like-role', 'near-home']);
    assert.deepEqual(toggleReason(['like-role', 'near-home'], 'like-role'), ['near-home']);
  });

  it('shows the chips that fit the stars: the low ones on 1-2 and a hidden posting, the high ones on 4-5, all on 3', () => {
    const low = chipsFor(1, []);
    assert.ok(low.includes('far') && low.includes('low-pay') && low.includes('not-my-job') && low.includes('hours'));
    assert.ok(!low.includes('good-pay') && !low.includes('near-home'));
    assert.deepEqual(chipsFor(null, []), low);
    const high = chipsFor(5, []);
    assert.ok(high.includes('like-role') && high.includes('good-pay') && high.includes('contract'));
    assert.ok(!high.includes('far') && !high.includes('low-pay'));
    assert.equal(chipsFor(3, []).length, Object.keys(RATING_REASON_LABEL).length);
  });

  it('keeps a chip picked that no longer fits, so it can be taken off', () => {
    assert.ok(chipsFor(5, ['far']).includes('far'));
  });

  it('drops the chips that no longer fit when the stars change', () => {
    const d = withStars({ stars: 2, reasons: ['far', 'hours'], note: 'lontano' }, 5);
    assert.deepEqual(d, { stars: 5, reasons: ['hours'], note: 'lontano' });
  });

  it('sends nothing when nothing changed (spaces around the note do not count)', () => {
    const a = draftOf({ stars: 4, reasons: ['like-role'], note: 'bello', at: '2026-12-01T10:00:00Z' });
    assert.ok(sameDraft(a, { ...a, note: ' bello ' }));
    assert.ok(!sameDraft(a, { ...a, reasons: [] }));
    assert.ok(!sameDraft(a, { ...a, stars: 3 }));
    assert.deepEqual(draftOf(null), { stars: null, reasons: [], note: '' });
  });

  it('says what each star means', () => {
    assert.equal(starsText(1), '1 stella su 5: Per niente');
    assert.equal(starsText(3), '3 stelle su 5: Così così');
  });
});

describe('what the AI learned', () => {
  const taste = (t: Partial<Taste>): Taste => ({
    summary: null, builtFrom: 0, updatedAt: null, edited: false, ratings: 0, newSince: 0, learning: false, rescoredAt: null, ...t,
  });
  const some = { likes: ['Lavoro in ufficio'], dislikes: [], dealBreakers: [] };

  it('says how to start when there are no ratings yet', () => {
    assert.match(tasteStatus(taste({}), 10), /Ancora nessun voto/);
  });

  it('counts the ratings and says when the summary is written again', () => {
    assert.equal(tasteStatus(taste({ ratings: 3, newSince: 3 }), 10), '3 voti finora · si aggiorna tra 7 voti.');
    assert.equal(tasteStatus(taste({ summary: some, builtFrom: 12, ratings: 21, newSince: 9 }), 10),
      'Imparato da 12 voti · si aggiorna tra 1 voto.');
    assert.equal(tasteStatus(taste({ summary: some, builtFrom: 12, edited: true, ratings: 22, newSince: 10 }), 10),
      'Imparato da 12 voti, con le tue correzioni · si aggiorna a breve.');
    assert.equal(tasteStatus(taste({ summary: some, ratings: 1, newSince: 1 }), 0), 'Scritto da te · aggiornamento automatico spento.');
    assert.match(tasteStatus(taste({ ratings: 30, learning: true }), 10), /sta aggiornando/);
  });

  it('corrects a list as one item a line', () => {
    assert.equal(toLines(['Ufficio', 'Vicino a casa']), 'Ufficio\nVicino a casa');
    assert.deepEqual(fromLines(' Ufficio \n\n Vicino a casa\n'), ['Ufficio', 'Vicino a casa']);
    assert.ok(isEmptyTaste(null));
    assert.ok(isEmptyTaste({ likes: [], dislikes: [], dealBreakers: [] }));
    assert.ok(!isEmptyTaste(some));
  });
});

describe('the stars on a card, for the keyboard and screen readers', () => {
  async function render(m: Match) {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const path = new URL('../src/jobs/RateRow.tsx', import.meta.url).href;
    type Row = (p: { m: Match; onChange: (m: Match) => void }) => null;
    const { RateRow } = await import(path) as { RateRow: Row };
    return load(renderToStaticMarkup(createElement(RateRow, { m, onChange: () => undefined })));
  }

  it('is a group of five radio buttons named «Ti piace?», each saying what it means', async () => {
    const $ = await render(match({}));
    assert.equal($('fieldset legend').text(), 'Ti piace?');
    const radios = $('input[type="radio"]').toArray();
    assert.equal(radios.length, 5);
    assert.equal(new Set(radios.map((r) => $(r).attr('name'))).size, 1);
    assert.equal($(radios[3]).parent().text(), '4 stelle su 5: Mi piace');
    assert.equal($('input:checked').length, 0);
    assert.equal($('.rate-why').length, 0);
  });

  it('shows the stars given and the reasons, which open «Perché?» again', async () => {
    const $ = await render(match({ rating: { stars: 2, reasons: ['far', 'hours'], note: '', at: '2026-12-01T10:00:00Z' } }));
    assert.equal($('input:checked').attr('value'), '2');
    assert.equal($('.star.on').length, 2);
    assert.equal($('.rate-why').text(), 'Troppo lontano, Orari / turni');
    assert.equal($('.rate-why').attr('aria-expanded'), 'false');
  });
});
