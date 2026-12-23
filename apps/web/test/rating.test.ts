import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { RATING_REASON_LABEL } from '../../../shared/rules.ts';
import type { Match, Taste } from '../src/api.ts';
import {
  agreementView, chipsFor, draftOf, examplesText, fromLines, isEmptyTaste, latestOnly, offersSave, panelOpened, reasonGiven, sameDraft, starsText,
  tasteLine, tasteShiftText, tasteStatus, toggleReason, toLines, undoAfterChange, undoAfterRating, undoText, withStars,
} from '../src/lib/rating.ts';
import { match } from './fixtures.ts';

// «Ti piace?» on the cards (stars, the chips of «Perché?», a note) and «Cosa l'AI ha imparato dai tuoi voti» in Profilo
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

describe('sending ratings', () => {
  /** A fake request per wish, answered when the test says so */
  function server() {
    const sent: (string | null)[] = [];
    const answers: (() => void)[] = [];
    const post = (wish: string | null) => new Promise<void>((done) => {
      sent.push(wish);
      answers.push(done);
    });
    return { sent, post, answer: async () => {
      answers.shift()!();
      await new Promise((r) => setTimeout(r, 0));
    } };
  }

  it('sends the newest only, one at a time: a choice made meanwhile waits, a third one replaces the second', async () => {
    const s = server();
    let idle = 0;
    const send = latestOnly(s.post, () => idle++);
    send('3 stelle');
    send('4 stelle');
    send('5 stelle');
    assert.deepEqual(s.sent, ['3 stelle']);
    await s.answer();
    assert.deepEqual(s.sent, ['3 stelle', '5 stelle']);
    await s.answer();
    assert.equal(idle, 1);
  });

  it('takes the stars back after a rating on its way, never before it', async () => {
    const s = server();
    const send = latestOnly(s.post, () => undefined);
    send('2 stelle');
    send(null);
    assert.deepEqual(s.sent, ['2 stelle']);
    await s.answer();
    assert.deepEqual(s.sent, ['2 stelle', null]);
  });

  it('stops at an error and says it', async () => {
    let error: unknown;
    const send = latestOnly(async () => {
      throw new Error('Server non raggiungibile');
    }, (err) => {
      error = err;
    });
    send('1 stella');
    await new Promise((r) => setTimeout(r, 0));
    assert.equal((error as Error).message, 'Server non raggiungibile');
  });

  it('leaves the «Non mi interessa» toast alone, showing the new chips only for its own posting', () => {
    const hidden = { m: match({ jobId: 'a', userState: 'hidden' }), to: 'new' as const };
    const ratedOther = match({ jobId: 'b', rating: { stars: 4, reasons: [], note: '', at: '2026-12-01T10:00:00Z' } });
    assert.equal(undoAfterRating(hidden, ratedOther), hidden);
    assert.equal(undoAfterRating(null, ratedOther), null);
    const why = { ...hidden.m, rating: { stars: null, reasons: ['far' as const], note: '', at: '2026-12-01T10:00:00Z' } };
    assert.deepEqual(undoAfterRating(hidden, why), { m: why, to: 'new' });
  });

  it('after «Non mi interessa», says the reason already given instead of asking «Perché?» again (#210)', () => {
    const at = '2026-12-01T10:00:00Z';
    assert.equal(reasonGiven(null), null);
    assert.equal(reasonGiven({ stars: 4, reasons: [], note: '  ', at }), null);
    assert.equal(reasonGiven({ stars: 2, reasons: ['far', 'hours'], note: 'turni', at }), 'Motivo già dato: Troppo lontano, Orari / turni.');
    assert.equal(reasonGiven({ stars: null, reasons: [], note: ' troppi turni nel weekend ', at }), 'Motivo già dato: «troppi turni nel weekend».');
    const long = reasonGiven({ stars: 1, reasons: [], note: 'parola '.repeat(30), at })!;
    // One line: the note cut at 60 characters
    assert.match(long, /^Motivo già dato: «parola parola .*…»\.$/);
    assert.equal(long.slice('Motivo già dato: «'.length, -'».'.length).length, 60);
  });

  it('offers «Annulla» when a posting leaves the list, back to where it was, and only then', () => {
    const expired = match({ userState: 'expired' });
    assert.deepEqual(undoAfterChange(expired, 'saved'), { m: expired, to: 'saved' });
    assert.deepEqual(undoAfterChange(expired, 'new'), { m: expired, to: 'new' });
    const hidden = match({ userState: 'hidden' });
    assert.deepEqual(undoAfterChange(hidden, 'new'), { m: hidden, to: 'new' });
    // Something else changed on a card already in «Scaduti» or «Nascosti da te» (its workplace, a place report)
    assert.equal(undoAfterChange(expired, undefined), null);
    assert.equal(undoAfterChange(expired, 'expired'), null);
    // Saved, applied, put back: they leave their list too, and go back where they were
    const saved = match({ userState: 'saved' });
    assert.deepEqual(undoAfterChange(saved, 'new'), { m: saved, to: 'new' });
    const applied = match({ userState: 'applied' });
    assert.deepEqual(undoAfterChange(applied, 'saved'), { m: applied, to: 'saved' });
    const back = match({ userState: 'new' });
    assert.deepEqual(undoAfterChange(back, 'applied'), { m: back, to: 'applied' });
    assert.equal(undoAfterChange(back, 'new'), null);
  });

  it('says what happened to the posting and where it is now, the same sentence for screen readers', () => {
    const now = Date.parse('2026-12-05T12:00:00Z');
    const m = (userState: Match['userState'], firstSeenAt = '2026-12-04T10:00:00Z') =>
      match({ title: 'Segretario/a studio dentistico', userState, firstSeenAt });
    const text = (u: Parameters<typeof undoText>[0]) => undoText(u, now);
    assert.equal(text({ m: m('saved'), to: 'new' }), '«Segretario/a studio dentistico» salvato: lo trovi in «Salvati».');
    assert.equal(text({ m: m('applied'), to: 'saved' }),
      '«Segretario/a studio dentistico» segnato tra le candidature: lo trovi in «Candidature».');
    assert.equal(text({ m: m('hidden'), to: 'new' }), "«Segretario/a studio dentistico» nascosto: lo trovi nell'archivio.");
    assert.equal(text({ m: m('expired'), to: 'saved' }), "«Segretario/a studio dentistico» scaduto: lo trovi nell'archivio.");
    assert.equal(text({ m: m('new'), to: 'saved' }), '«Segretario/a studio dentistico» tolto dai salvati: è di nuovo in «Da vedere».');
    assert.equal(text({ m: m('new'), to: 'applied' }), '«Segretario/a studio dentistico» tolto dalle candidature: è di nuovo in «Da vedere».');
    // Seen over 21 days ago: put back, it is among the older ones of the archive
    assert.equal(text({ m: m('new', '2026-11-01T10:00:00Z'), to: 'hidden' }),
      "«Segretario/a studio dentistico» non più nascosto: lo trovi nell'archivio.");
  });
});

describe('what the ratings did to a score', () => {
  it('says why on the card, and nothing when they moved nothing', () => {
    assert.equal(tasteLine({ tasteShift: 6, tasteNote: 'Simile agli studi medici che ti sono piaciuti.' }, 'Alex Prova'),
      'Dai tuoi voti: Simile agli studi medici che ti sono piaciuti');
    assert.equal(tasteLine({ tasteShift: -1, tasteNote: '' }, 'Alex Prova'), 'Dai tuoi voti: simile ad annunci che non ti sono piaciuti');
    assert.equal(tasteLine({ tasteShift: 0, tasteNote: 'x' }, 'Alex Prova'), null);
  });

  it('gives the points apart, for under the score (#236)', () => {
    assert.deepEqual(tasteShiftText(6), { short: '+6', words: '6 punti in più dai tuoi voti' });
    assert.deepEqual(tasteShiftText(-1), { short: '−1', words: '1 punto in meno dai tuoi voti' });
    assert.equal(tasteShiftText(0), null);
    assert.equal(tasteShiftText(null), null);
  });
});

describe('what the AI learned', () => {
  const taste = (t: Partial<Taste>): Taste => ({
    summary: null, builtFrom: 0, updatedAt: null, edited: false, ratings: 0, newSince: 0, learning: false, rescoredAt: null,
    agreement: { rated: 0, agree: 0, before: null }, examplesBy: 'words', ...t,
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
    assert.equal(tasteStatus(taste({ summary: some, ratings: 1, newSince: 1 }), 0), 'Scritto da te · spento: i voti non cambiano i punteggi.');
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

describe("«Quanto l'AI ti capisce»", () => {
  it('waits for enough star ratings, saying how many there are', () => {
    const v = agreementView({ rated: 4, agree: 3, before: null });
    assert.equal(v.share, null);
    assert.match(v.text, /^Dopo 10 voti con le stelle .* \(finora 4 voti\)\.$/);
  });

  it('says how often the score was right, in tenths, and what right means', () => {
    const v = agreementView({ rated: 30, agree: 21, before: null });
    assert.equal(v.share, '7 volte su 10');
    assert.equal(v.text, 'Negli ultimi 30 voti con le stelle il punteggio era quello giusto 21 volte: «Molto adatto» per 4–5 stelle, '
      + '«Adatto» per 3, «Poco adatto» per 1–2.');
    assert.equal(v.before, null);
  });

  it('compares with the ratings before, so it shows whether learning helps', () => {
    assert.equal(agreementView({ rated: 30, agree: 21, before: { rated: 30, agree: 15 } }).before, 'Nei 30 voti prima: 5 volte su 10 (ora va meglio).');
    assert.equal(agreementView({ rated: 30, agree: 15, before: { rated: 20, agree: 14 } }).before, 'Nei 20 voti prima: 7 volte su 10 (ora va un po’ peggio).');
    assert.match(agreementView({ rated: 30, agree: 15, before: { rated: 30, agree: 16 } }).before!, /più o meno come ora/);
  });

  it('shows in Profilo under its own heading, the share first', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const path = new URL('../src/profile/TasteSection.tsx', import.meta.url).href;
    type Box = (p: { view: ReturnType<typeof agreementView> }) => null;
    const { AgreementBox } = await import(path) as { AgreementBox: Box };
    const view = agreementView({ rated: 30, agree: 21, before: { rated: 30, agree: 15 } });
    const $ = load(renderToStaticMarkup(createElement(AgreementBox, { view })));
    assert.equal($('h3').text(), "Quanto l'AI ti capisce");
    assert.match($.text(), /^Quanto l'AI ti capisce7 volte su 10Negli ultimi 30 voti.*Nei 30 voti prima: 5 volte su 10/);
    const waiting = load(renderToStaticMarkup(createElement(AgreementBox, { view: agreementView({ rated: 3, agree: 1, before: null }) })));
    assert.doesNotMatch(waiting.text(), /volte? su 10/);
  });
});

/** The words that name a group of buttons */
const named = ($: ReturnType<typeof load>, group: string) => $(`[id="${$(group).attr('aria-labelledby')}"]`).text();

describe('«Perché?» after «Non mi interessa»', () => {
  async function render(m: Match) {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('./markup.ts');
    const path = new URL('../src/jobs/RateRow.tsx', import.meta.url).href;
    type Why = (p: { m: Match; onChange: (m: Match) => void }) => null;
    const { HideWhy } = await import(path) as { HideWhy: Why };
    return load(renderToStaticMarkup(createElement(HideWhy, { m, onChange: () => undefined })));
  }

  it('asks with the chips of a low rating when the posting has no reason yet', async () => {
    const $ = await render(match({ userState: 'hidden', rating: { stars: 3, reasons: [], note: '', at: '2026-12-01T10:00:00Z' } }));
    assert.equal(named($, '[role="group"]'), 'Perché? (facoltativo)');
    assert.deepEqual($('.reason-chip').toArray().map((c) => $(c).text()), chipsFor(null, []).map((r) => RATING_REASON_LABEL[r]));
  });

  it('says the reason given with the stars stands, with «Cambia», and asks nothing', async () => {
    const $ = await render(match({ userState: 'hidden', rating: { stars: 2, reasons: ['far'], note: '', at: '2026-12-01T10:00:00Z' } }));
    assert.equal($('button').prev().text(), 'Motivo già dato: Troppo lontano.');
    assert.equal($('button').text(), 'Cambia');
    assert.equal($('.reason-chip').length, 0);
  });
});

describe('the stars on a card, for the keyboard and screen readers', () => {
  async function render(m: Match) {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('./markup.ts');
    const path = new URL('../src/jobs/RateRow.tsx', import.meta.url).href;
    type Row = (p: { m: Match; at: 'card'; onChange: (m: Match) => void }) => null;
    const { RateRow } = await import(path) as { RateRow: Row };
    return load(renderToStaticMarkup(createElement(RateRow, { m, at: 'card', onChange: () => undefined })));
  }

  it('is a group of five buttons named «Ti piace?», each saying what it means', async () => {
    const $ = await render(match({}));
    assert.equal(named($, '[role=group]'), 'Ti piace?');
    const stars = $('[role=group] button');
    assert.equal(stars.length, 5);
    assert.equal(stars.eq(3).attr('aria-label'), '4 stelle su 5: Mi piace');
    assert.equal(stars.filter('[aria-pressed=true]').length, 0);
    assert.equal($('.rate-why').length, 0);
  });

  it('shows the stars given and the reasons, which open «Perché?» again', async () => {
    const $ = await render(match({ rating: { stars: 2, reasons: ['far', 'hours'], note: '', at: '2026-12-01T10:00:00Z' } }));
    assert.equal($('[aria-pressed=true]').attr('aria-label'), starsText(2));
    assert.equal($('.star.on').length, 2);
    assert.equal($('.rate-why').text(), 'Troppo lontano, Orari / turni');
    // A real toggle: it says whether «Perché?» is open, and names what it opens
    assert.equal($('.rate-why').attr('aria-expanded'), 'false');
    assert.ok($('.rate-why').attr('aria-controls'));
  });
});

describe('how the AI\'s examples are picked, in Profilo', () => {
  it('says by content with the comparing model, else by title and role, and where to get the model', () => {
    assert.match(examplesText('meaning'), /più simili per contenuto, anche se scritti con altre parole/);
    assert.match(examplesText('words'), /con un titolo o un ruolo in comune.*«Confronto tra annunci» \(Impostazioni → Modello AI\)/);
  });
});

describe('after the stars', () => {
  it('offers to save a posting given 4 or 5 stars, only while it is in «Da vedere»', () => {
    assert.equal(offersSave({ userState: 'new' }, 5), true);
    assert.equal(offersSave({ userState: 'new' }, 4), true);
    assert.equal(offersSave({ userState: 'new' }, 3), false);
    assert.equal(offersSave({ userState: 'new' }, null), false);
    assert.equal(offersSave({ userState: 'saved' }, 5), false);
    assert.equal(offersSave({ userState: 'applied' }, 5), false);
  });

  it('keeps one «Perché?» panel open: opening another closes the one before', () => {
    const closed: string[] = [];
    const doneA = panelOpened('a', () => closed.push('a'));
    panelOpened('a', () => closed.push('a again'));
    assert.equal(closed.length, 0);
    const doneB = panelOpened('b', () => closed.push('b'));
    assert.deepEqual(closed, ['a again']);
    // The first one closing late doesn't forget the open one
    doneA();
    panelOpened('c', () => closed.push('c'));
    assert.deepEqual(closed, ['a again', 'b']);
    doneB();
  });
});
