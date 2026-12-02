import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { activityLine, activityLines, etaText } from '../../../shared/activity.ts';
import type { Activity, ActivityQueue } from '../../../shared/types.ts';

const labels = { linkedin: 'LinkedIn', jooble: 'Jooble', freehire: 'freehire' };
const clock = (iso: string) => iso.slice(11, 16);
const queue = (q: Partial<ActivityQueue>): ActivityQueue =>
  ({ phase: 'idle', startedAt: null, done: 0, total: 0, ready: 0, etaMs: null, ...q });
const activity = (a: Partial<Activity>): Activity =>
  ({ at: 0, queue: queue({}), waiting: [], searching: [], nextSearchAt: null, companies: null, ...a });
const line = (a: Partial<Activity>, connected = true) => activityLine(activity(a), connected, labels, clock);

describe('activity line', () => {
  it('shows the AI round with a bar, the count and the time left', () => {
    const l = line({ queue: queue({ phase: 'working', done: 142, total: 380, ready: 238, etaMs: 25 * 60_000 }) })!;
    assert.equal(l.text, "L'AI sta valutando gli annunci: 142 di 380 · circa 25 min");
    assert.equal(l.short, "L'AI valuta: 142 di 380");
    assert.equal(l.percent, 37);
  });

  it('never shows 100% before the end, and has no bar for a few postings', () => {
    assert.equal(line({ queue: queue({ phase: 'working', done: 999, total: 1000, ready: 1 }) })!.percent, 99);
    const few = line({ queue: queue({ phase: 'working', done: 0, total: 2, ready: 2 }) })!;
    assert.equal(few.text, "L'AI sta valutando 2 annunci…");
    assert.equal(few.percent, null);
  });

  it('says when the AI does not answer, searches, waits for a source or is up to date', () => {
    assert.equal(line({ queue: queue({ phase: 'llm-down', total: 3, ready: 3 }) })!.text, "L'AI non risponde: 3 annunci aspettano. Riprovo da solo.");
    const search = line({ searching: ['linkedin'] })!;
    assert.equal(search.text, 'Cerco nuovi annunci su LinkedIn…');
    assert.equal(search.pulse, true);
    assert.equal(line({ searching: ['jooble', 'freehire', 'linkedin'] })!.text, 'Cerco nuovi annunci su 3 siti…');
    assert.equal(line({ waiting: [{ source: 'linkedin', count: 21, until: '2026-12-02T13:10:00.000Z' }] })!.text,
      '21 annunci in attesa di LinkedIn: riprovo alle 13:10');
    assert.equal(line({ nextSearchAt: '2026-12-02T15:40:00.000Z' })!.text, 'Tutto aggiornato · prossima ricerca alle 15:40');
    assert.equal(line({ queue: queue({ phase: 'done', done: 380, total: 380 }) })!.text, 'Fatto: 380 annunci valutati');
  });

  it('shows the companies being looked up again, after the AI round', () => {
    const l = line({ companies: { done: 3, total: 12 } })!;
    assert.equal(l.text, 'Cerco informazioni sulle aziende: 3 di 12');
    assert.equal(l.percent, 25);
    assert.match(line({ companies: { done: 3, total: 12 }, queue: queue({ phase: 'working', done: 1, total: 20, ready: 19 }) })!.text, /^L'AI sta valutando/);
  });

  it('lists everything at once for «Stato», most important first', () => {
    const all = activityLines(activity({
      queue: queue({ phase: 'working', done: 2, total: 20, ready: 18 }), searching: ['jooble'],
      waiting: [{ source: 'linkedin', count: 8, until: '2026-12-02T13:14:00.000Z' }, { source: null, count: 1, until: '2026-12-02T12:45:00.000Z' }],
    }), true, labels, clock);
    assert.deepEqual(all.map((l) => l.detail), [
      "L'AI sta valutando gli annunci: 2 di 20",
      'Cerco nuovi annunci su Jooble…',
      '8 annunci di LinkedIn aspettano la descrizione completa: riprovo alle 13:14.',
      "L'AI non è riuscita a valutare 1 annuncio: riprovo alle 12:45.",
    ]);
    assert.equal(activityLines(activity({ nextSearchAt: '2026-12-02T12:56:00.000Z' }), true, labels, clock)[0]!.detail,
      'Niente in corso. Prossima ricerca alle 12:56.');
  });

  it('says when the page lost the server, and nothing before the first data', () => {
    assert.equal(line({}, false)!.tone, 'offline');
    assert.equal(activityLine(undefined, true, labels, clock), null);
  });
});

describe('etaText', () => {
  it('rounds the time left', () => {
    assert.equal(etaText(30_000), 'meno di un minuto');
    assert.equal(etaText(7 * 60_000), '7 min');
    assert.equal(etaText(23 * 60_000), '25 min');
    assert.equal(etaText(70 * 60_000), '1 ora e 10 min');
    assert.equal(etaText(119 * 60_000), '2 ore');
  });
});
