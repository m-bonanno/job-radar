import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { activityLine } from '../../../shared/activity.ts';
import type { Activity, ActivityQueue, AiSetup, SourceStatus, Status } from '../../../shared/types.ts';
import { announce, heldPercent, NOT_HELD, statusIcon, statusLines, type Said } from '../src/lib/statusIcon.ts';
import type { Trouble } from '../src/lib/nav.ts';

// The status icon of the header (#336): its look and name, its ring, what is read out, and its panel rendered to HTML
register('./tsx-loader.ts', import.meta.url);

const NEXT = '2026-12-02T14:20:00.000Z';
const activity = (queue: Partial<ActivityQueue> = {}, more: Partial<Activity> = {}): Activity => ({
  at: 0, waiting: [], searching: [], nextSearchAt: NEXT, companies: null, transit: null,
  queue: { phase: 'idle', startedAt: '2026-12-02T10:00:00.000Z', done: 0, total: 0, ready: 0, etaMs: null, ...queue }, ...more,
});
const working = activity({ phase: 'working', done: 12, total: 40, ready: 28 });
const SETUP = 'install' as unknown as AiSetup;
const icon = (a: Activity | undefined, o: { live?: boolean; setup?: AiSetup | null; trouble?: Trouble | null; newer?: boolean; manage?: boolean } = {}) =>
  statusIcon({ line: activityLine(a, o.live ?? true, {}, (iso) => iso.slice(11, 16), o.setup ?? null, o.manage), trouble: o.trouble ?? null, newer: o.newer });

describe('the status icon (#336)', () => {
  it('is quiet when all is well, before the first data and while postings wait on purpose', () => {
    assert.deepEqual(icon(activity()), { look: 'ok', name: 'Stato: Tutto aggiornato' });
    assert.deepEqual(icon(undefined), { look: 'ok', name: 'Stato' });
    assert.equal(icon(activity({}, { waiting: [{ source: 'linkedin', count: 3, until: NEXT }] })).look, 'ok');
  });

  it('is at work with the count in its name', () => {
    assert.deepEqual(icon(working), { look: 'busy', name: "Stato: L'AI valuta: 12 di 40" });
    assert.equal(icon(activity({}, { searching: ['freehire'] })).look, 'busy');
  });

  it('is red for the AI that doesn\'t answer and a lost connection, before any step to take', () => {
    assert.deepEqual(icon(activity({ phase: 'llm-down', ready: 2 }), { trouble: 'nosource' }), { look: 'bad', name: "Stato: L'AI non risponde: riprovo da solo" });
    assert.equal(icon(activity(), { live: false }).look, 'bad');
  });

  it('is amber for a step, also with no source on while the AI works', () => {
    assert.deepEqual(icon(activity(), { setup: SETUP, trouble: 'setup' }), { look: 'todo', name: 'Stato: AI da installare' });
    assert.deepEqual(icon(working, { trouble: 'nosource' }), { look: 'todo', name: 'Stato: Nessuna fonte accesa' });
  });

  it('stays quiet for a step «Primi passi» shows, and tells a member the AI isn\'t ready', () => {
    assert.equal(icon(activity(), { setup: SETUP }).look, 'ok');
    assert.deepEqual(icon(activity(), { setup: SETUP, trouble: 'setup', manage: false }), { look: 'todo', name: 'Stato: AI non ancora pronta' });
  });

  it('says a newer version in its name', () => {
    assert.equal(icon(activity(), { newer: true }).name, "Stato: Tutto aggiornato, c'è una nuova versione");
  });
});

describe('the ring around it', () => {
  it('never goes back in a round, and starts again with the next', () => {
    let held = NOT_HELD;
    const at = (percent: number | null, queue: Partial<ActivityQueue> = {}) => {
      const r = heldPercent(held, activity({ phase: 'working', startedAt: 'a', ...queue }), percent);
      held = r.held;
      return r.percent;
    };
    assert.deepEqual([at(30), at(20), at(null), at(25), at(40)], [30, 30, null, 30, 40]);
    assert.equal(at(5, { startedAt: 'b' }), 5);
    // «Fatto» isn't held: work coming back in the same round shows its real progress
    assert.deepEqual([at(100, { phase: 'done', startedAt: 'b' }), at(60, { startedAt: 'b' })], [100, 60]);
  });
});

describe('what screen readers hear', () => {
  it('is a change of phase, at most once every 30 seconds', () => {
    let last: Said = { at: 0 };
    const at = (seconds: number, queue: Partial<ActivityQueue>, setup: AiSetup | null = null) => {
      const r = announce(last, activity(queue), setup, 1e12 + seconds * 1000);
      last = r.last;
      return r.say;
    };
    assert.equal(at(0, { phase: 'working', total: 40 }), "L'AI ha iniziato a valutare 40 annunci.");
    assert.equal(at(5, { phase: 'working', total: 41 }), null);
    assert.equal(at(10, { phase: 'llm-down' }), null, 'too soon after the last one');
    assert.equal(at(35, { phase: 'working', total: 41 }), "L'AI è tornata a funzionare.");
    assert.equal(at(70, { phase: 'done', done: 41 }), "L'AI ha finito: 41 annunci valutati.");
    assert.equal(at(110, { phase: 'llm-down' }, SETUP), null, 'still to install: no news');
  });
});

describe('its panel', () => {
  const source = (more: Partial<SourceStatus>): SourceStatus => ({
    id: 'freehire', label: 'freehire', enabled: true, running: false, pollMinutes: 60, lastRunAt: '2026-12-02T10:00:00.000Z', lastOkAt: null,
    lastError: null, fitsWeek: 0, pausedUntil: null, nextRunAt: NEXT, health: { state: 'ok', label: 'Attiva', note: null }, ...more,
  } as SourceStatus);
  async function panel(a: Activity | undefined, o: { manage?: boolean; setup?: AiSetup | null; trouble?: Trouble | null; sources?: SourceStatus[] } = {}) {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { StatusPanel } = await import('../src/components/StatusButton.tsx');
    const { manage = true, setup = null, trouble = null, sources = [source({})] } = o;
    const status = { sources, update: { current: '0.64.0', latest: null }, version: '0.64.0' } as unknown as Status;
    return load(renderToStaticMarkup(createElement(StatusPanel, {
      lines: statusLines(a, true, setup, manage, trouble), status, now: Date.parse('2026-12-02T10:05:00.000Z'),
      open: manage ? { step: () => undefined, stepName: () => 'Impostazioni', status: () => undefined } : undefined,
    })));
  }

  it('says everything going on and when each source searches, with the way to «Stato»', async () => {
    const $ = await panel(activity({ phase: 'working', done: 12, total: 40, ready: 28 }, { searching: ['freehire'] }));
    assert.match($.text(), /12 di 40/);
    assert.match($.text(), /Cerco nuovi annunci su freehire/);
    assert.match($('ul li').text(), /^freehireultima ricerca 5 min fa, prossima /);
    assert.equal($('a').attr('href'), '#stato');
    assert.equal($('button').length, 0);
  });

  it('has the button of a step, also for no source on while the AI works', async () => {
    assert.equal((await panel(activity(), { setup: SETUP, trouble: 'setup' }))('button').text(), 'Apri Impostazioni');
    const $ = await panel(working, { trouble: 'nosource', sources: [source({ enabled: false })] });
    assert.match($.text(), /^Nessuna fonte accesa: non cerco annunci.*12 di 40/);
    assert.equal($('ul').length, 0);
  });

  it('names a paused source, not one that works', async () => {
    const $ = await panel(activity(), { sources: [source({}), source({ id: 'jooble', label: 'Jooble', health: { state: 'paused', label: 'In pausa', note: null } })] });
    assert.deepEqual($('ul li').map((_, li) => $(li).text().includes('In pausa')).get(), [false, true]);
    assert.doesNotMatch($.text(), /Attiva/);
  });

  it('gives a member the words, who to ask, and no buttons', async () => {
    const $ = await panel(activity(), { manage: false, setup: SETUP, trouble: 'setup' });
    assert.match($.text(), /la installa chi gestisce Job Radar/);
    assert.equal($('button, a').length, 0);
  });
});
