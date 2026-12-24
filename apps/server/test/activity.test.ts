import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { activityLine, activityLines, aiNeeded, aiState, etaText, OFFLINE_TEXT, transitImportText } from '../../../shared/activity.ts';
import type { Activity, ActivityQueue, TransitImport } from '../../../shared/types.ts';

const labels = { linkedin: 'LinkedIn', jooble: 'Jooble', freehire: 'freehire' };
const clock = (iso: string) => iso.slice(11, 16);
const queue = (q: Partial<ActivityQueue>): ActivityQueue =>
  ({ phase: 'idle', startedAt: null, done: 0, total: 0, ready: 0, etaMs: null, ...q });
const activity = (a: Partial<Activity>): Activity =>
  ({ at: 0, queue: queue({}), waiting: [], searching: [], nextSearchAt: null, companies: null, transit: null, ...a });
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
    assert.equal(line({ nextSearchAt: '2026-12-02T15:40:00.000Z' })!.text, 'Tutto aggiornato · prossima ricerca alle 15:40');
    assert.equal(line({ queue: queue({ phase: 'done', done: 380, total: 380 }) })!.text, 'Fatto: 380 annunci valutati');
  });

  it('shows the companies being looked up again, after the AI round', () => {
    const l = line({ companies: { done: 3, total: 12 } })!;
    assert.equal(l.text, 'Cerco informazioni sulle aziende: 3 di 12');
    assert.equal(l.percent, 25);
    assert.match(line({ companies: { done: 3, total: 12 }, queue: queue({ phase: 'working', done: 1, total: 20, ready: 19 }) })!.text, /^L'AI sta valutando/);
  });

  it('shows the bus timetables being downloaded and read (Impostazioni → «Autobus»)', () => {
    const t = (x: Partial<TransitImport>): TransitImport =>
      ({ phase: 'download', feed: 'Bus di Esempio', done: 0, total: 1, received: 12e6, size: 30e6, error: null, at: null, ...x });
    const l = line({ transit: t({}) })!;
    assert.equal(l.text, 'Scarico gli orari degli autobus di Bus di Esempio: 12 MB di 30 MB');
    assert.equal(l.percent, 40);
    assert.equal(transitImportText(t({ size: null, received: 0 }))!.percent, null);
    assert.equal(transitImportText(t({ phase: 'read', done: 1, total: 2 }))!.text, 'Leggo gli orari degli autobus di Bus di Esempio (2 di 2)…');
    assert.match(transitImportText(t({ phase: 'catalog', feed: null }))!.text, /Cerco gli orari/);
    assert.equal(transitImportText(t({ phase: 'done' })), null);
    assert.equal(transitImportText(t({ phase: 'failed', error: 'no' })), null);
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

  it('says in amber, not red, that the AI is still to install, first, and opens where it is installed', () => {
    const waits = line({ queue: queue({ phase: 'llm-down', total: 3, ready: 3 }), nextSearchAt: '2026-12-02T15:40:00.000Z' })!;
    assert.equal(waits.tone, 'bad');
    const setup = activityLine(activity({ queue: queue({ phase: 'llm-down', total: 3, ready: 3 }), searching: ['jooble'] }), true, labels, clock, 'no-ollama')!;
    assert.deepEqual([setup.id, setup.tone, setup.text], ['setup', 'setup', 'AI da installare: 3 annunci aspettano']);
    // Nothing waiting yet (the first search hasn't run): still the first thing to say, never «Tutto aggiornato»
    const first = activityLine(activity({ nextSearchAt: '2026-12-02T15:40:00.000Z' }), true, labels, clock, 'no-model')!;
    assert.deepEqual([first.text, first.short], ['AI da installare', 'AI da installare'], 'the header\'s words');
    // «Stato» lists the rest after it, and no "doesn't answer" line
    const all = activityLines(activity({ queue: queue({ phase: 'llm-down', ready: 1 }), searching: ['jooble'] }), true, labels, clock, 'no-model');
    assert.deepEqual(all.map((l) => l.id), ['setup', 'search']);
    // Working means it was installed since the status was read
    assert.equal(activityLine(activity({ queue: queue({ phase: 'working', ready: 2, total: 2 }) }), true, labels, clock, 'no-model')!.id, 'queue');
  });

  it('says nothing of an AI turned off on purpose, but what an AI on the internet does (#370)', () => {
    const off = (phase: ActivityQueue['phase']) => activityLines(
      activity({ queue: queue({ phase, ready: 2, total: 2 }), nextSearchAt: '2026-12-02T15:40:00.000Z' }), true, labels, clock, 'off',
    ).map((l) => l.id);
    assert.deepEqual(off('llm-down'), ['idle'], 'up to date, with the next search');
    assert.deepEqual(off('working'), ['queue']);
  });

  it('never says all is up to date when every source is off: nothing would happen by itself', () => {
    const off = line({ nextSearchAt: null })!;
    assert.deepEqual([off.id, off.tone, off.text], ['nosource', 'setup', 'Nessuna fonte accesa: non cerco annunci']);
  });

  it('tells a member whom to ask about what only whoever manages Job Radar can fix (#248)', () => {
    const setup = activityLine(activity({ queue: queue({ phase: 'llm-down', ready: 2 }) }), true, labels, clock, 'no-model', false)!;
    assert.deepEqual([setup.id, setup.tone, setup.text, setup.short],
      ['setup', 'setup', "L'AI non è ancora pronta: la installa chi gestisce Job Radar", 'AI non ancora pronta']);
    const off = activityLine(activity({ nextSearchAt: null }), true, labels, clock, null, false)!;
    assert.deepEqual([off.id, off.text], ['nosource', 'Nessuna fonte accesa: chiedi a chi gestisce Job Radar']);
  });

  it('says when the page lost the server, and nothing before the first data', () => {
    assert.equal(line({}, false)!.tone, 'offline');
    assert.equal(line({}, false)!.text, OFFLINE_TEXT);
    assert.equal(activityLine(undefined, true, labels, clock), null);
  });

  it('reads as up to date in the status icon while postings only wait for a source, and lists them in «Stato»', () => {
    const waiting = {
      waiting: [{ source: 'linkedin' as const, count: 8, until: '2026-12-02T13:14:00.000Z' }, { source: null, count: 1, until: '2026-12-02T13:20:00.000Z' }],
      nextSearchAt: '2026-12-02T13:40:00.000Z',
    };
    const top = line(waiting)!;
    assert.equal(top.text, 'Tutto aggiornato · prossima ricerca alle 13:40');
    assert.equal(top.tone, 'quiet');
    assert.deepEqual(activityLines(activity(waiting), true, labels, clock).map((l) => [l.id, l.tone]), [['wait:linkedin', 'paused'], ['wait:ai', 'paused']]);
    // Real work still comes first, waiting or not
    assert.equal(line({ ...waiting, searching: ['jooble'] })!.text, 'Cerco nuovi annunci su Jooble…');
    assert.equal(line({ ...waiting, queue: queue({ phase: 'done', done: 3, total: 3 }) })!.text, 'Fatto: 3 annunci valutati');
  });

  it('keeps each line\'s id while its text changes, and never repeats an id', () => {
    const at = (done: number) => activityLines(activity({
      queue: queue({ phase: 'working', done, total: 40, ready: 40 - done, etaMs: 60_000 * (40 - done) }), searching: ['jooble'],
      companies: { done, total: 30 }, waiting: [{ source: 'linkedin', count: 8 + done, until: '2026-12-02T13:14:00.000Z' }],
    }), true, labels, clock);
    const before = at(5);
    const after = at(6);
    assert.notDeepEqual(before.map((l) => l.detail), after.map((l) => l.detail));
    assert.deepEqual(before.map((l) => l.id), ['queue', 'companies', 'search', 'wait:linkedin']);
    assert.deepEqual(after.map((l) => l.id), before.map((l) => l.id));
    // The AI's line is the same row whether it works or stops answering
    assert.equal(line({ queue: queue({ phase: 'llm-down', total: 40, ready: 35, done: 5 }) })!.id, 'queue');
    assert.equal(line({ queue: queue({ phase: 'done', done: 40, total: 40 }) })!.id, 'done');
    assert.equal(line({ nextSearchAt: '2026-12-02T13:40:00.000Z' })!.id, 'idle');
    assert.equal(line({}, false)!.id, 'offline');
    const all = activityLines(activity({
      queue: queue({ phase: 'done', done: 3, total: 3 }), searching: ['jooble', 'linkedin'], companies: { done: 1, total: 2 },
      waiting: [{ source: 'linkedin', count: 2, until: '2026-12-02T13:14:00.000Z' }, { source: 'jooble', count: 1, until: '2026-12-02T13:15:00.000Z' },
        { source: null, count: 1, until: '2026-12-02T13:16:00.000Z' }],
    }), true, labels, clock);
    assert.equal(new Set(all.map((l) => l.id)).size, all.length);
  });
});

describe('aiState', () => {
  it('follows the live queue first, then the last check of the status', () => {
    assert.equal(aiState('llm-down', true), 'down');
    assert.equal(aiState('working', false), 'down');
    assert.equal(aiState(undefined, false), 'down');
    assert.equal(aiState('working', true), 'working');
    for (const phase of ['idle', 'waiting', 'done', undefined] as const) assert.equal(aiState(phase, true), 'ready');
  });

  it('tells the AI still to install apart from a breakdown, unless the live queue shows it working', () => {
    assert.equal(aiState('llm-down', false, 'no-ollama'), 'setup');
    assert.equal(aiState(undefined, false, 'no-model'), 'setup');
    assert.equal(aiState('working', true, 'no-model'), 'working');
    assert.equal(aiState('llm-down', false, 'off'), 'off');
    assert.equal(aiState('working', false, 'off'), 'off', 'what works is an AI on the internet');
    assert.equal(aiState('llm-down', false, null), 'down');
  });

  it('asks for the AI here only while a profile the reader sees has no AI at all (#248)', () => {
    // Nothing installed, a profile without the AI on the internet: still to install
    assert.deepEqual(aiNeeded({ setup: 'no-ollama', noAi: ['p1'], healthy: false }), { setup: 'no-ollama', healthy: false });
    // Every profile seen (a member: their own) on Claude or DeepSeek: nobody waits for the AI here, nor is it "down"
    const cloud = aiNeeded({ setup: 'no-ollama', noAi: [], healthy: false });
    assert.deepEqual(cloud, { setup: null, healthy: true });
    assert.equal(aiState('idle', cloud.healthy, cloud.setup), 'ready');
    assert.equal(activityLine(activity({ nextSearchAt: '2026-12-02T15:40:00.000Z' }), true, labels, clock, cloud.setup, false)!.id, 'idle');
    // Installed: as the status says, down or not
    assert.deepEqual(aiNeeded({ setup: null, noAi: [], healthy: false }), { setup: null, healthy: false });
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
