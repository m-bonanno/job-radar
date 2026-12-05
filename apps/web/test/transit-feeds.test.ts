import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { currentText, dayText, feedTitle, importing, jobText } from '../src/lib/transitFeeds.ts';
import type { TransitFeed, TransitFeedsState, TransitImport } from '../../../shared/types.ts';

// Impostazioni → «Autobus» (#111): what the page says of the timetable in use and of the import. Invented feeds.

const feed = (f: Partial<TransitFeed> = {}): TransitFeed =>
  ({ id: 'mdb-1', provider: 'Bus di Esempio', name: '', area: 'Borgo, Lombardia', license: null, inactive: false, ...f });
const state = (s: Partial<TransitFeedsState> = {}): TransitFeedsState =>
  ({ current: null, chosen: [], checkedAt: null, job: null, homes: 1, ...s });
const job = (j: Partial<TransitImport>): TransitImport =>
  ({ phase: 'download', feed: 'Bus di Esempio', done: 0, total: 1, received: 0, size: null, error: null, at: null, ...j });

describe('Impostazioni → «Autobus»', () => {
  it('names a feed by its company, and by its own name when it says more', () => {
    assert.equal(feedTitle(feed()), 'Bus di Esempio');
    assert.equal(feedTitle(feed({ name: 'Bus di Esempio' })), 'Bus di Esempio');
    assert.equal(feedTitle(feed({ name: 'Extraurbano' })), 'Bus di Esempio · Extraurbano');
    assert.equal(dayText('2027-06-30'), '30 giugno 2027');
  });

  it('says which timetable is in use, and warns that one imported by hand would be replaced', () => {
    assert.match(currentText(state()).text, /Nessun orario/);
    const byApp = currentText(state({
      current: { sources: ['Bus di Esempio (GTFS, 2026-11-01 - 2027-06-30)'], validTo: '2027-06-30', trips: 12345, byApp: true },
      chosen: [feed({ name: 'Urbano' })],
    }));
    assert.equal(byApp.text, 'Orari in uso: Bus di Esempio · Urbano, validi fino al 30 giugno 2027 (12.345 corse nei dintorni di casa).');
    assert.equal(byApp.manual, false);
    const hand = currentText(state({ current: { sources: ['Urbano, orario invernale'], validTo: '2027-06-08', trips: 10, byApp: false } }));
    assert.equal(hand.manual, true);
    assert.match(hand.text, /importati a mano: Urbano, orario invernale/);
  });

  it('follows the import while it runs, then says how it went', () => {
    assert.equal(jobText(null), null);
    const dl = jobText(job({ received: 5e6, size: 20e6 }))!;
    assert.deepEqual([dl.tone, dl.percent], ['busy', 25]);
    assert.ok(importing(job({ phase: 'read' })));
    assert.equal(jobText(job({ phase: 'done', at: '2026-12-05T10:00:00Z' }))!.tone, 'ok');
    const failed = jobText(job({ phase: 'failed', error: 'Mobility Database HTTP 503' }))!;
    assert.equal(failed.text, 'Non è riuscito: Mobility Database HTTP 503. Gli orari di prima restano.');
    assert.equal(importing(job({ phase: 'failed' })), false);
  });
});
