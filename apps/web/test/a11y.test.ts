import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { focusLost, focusTarget, nextInList, pageTitle } from '../src/lib/a11y.ts';
import { activityLine } from '../../../shared/activity.ts';
import type { Activity } from '../../../shared/types.ts';

// Accessibility of the web UI: its pure helpers, and the activity strip rendered to HTML (tsx-loader.ts)
register('./tsx-loader.ts', import.meta.url);

describe('focus after a chip, a suggestion or a CV removed itself (#166)', () => {
  // A stand-in for the part of the page: the elements marked data-term, as the browser would list them
  const el = (term: string) => ({ term, getAttribute: (name: string) => (name === 'data-term' ? term : null) });
  const root = (terms: string[]) => ({
    querySelectorAll: (selector: string) => (selector === '[data-term]' ? terms.map(el) : []),
  }) as unknown as ParentNode;

  it('finds the next one by its key, quotes and all, and nothing without a key or a match', () => {
    const terms = ['segretario/a', 'receptionist "junior"', 'back office'];
    const before = [...terms, 'impiegato/a'];
    const next = nextInList(before, terms, 'impiegato/a');
    assert.equal(next, 'back office');
    assert.equal((focusTarget(root(terms), 'term', 'receptionist "junior"') as unknown as { term: string }).term, 'receptionist "junior"');
    assert.equal(focusTarget(root(terms), 'term', undefined), undefined);
    assert.equal(focusTarget(root(terms), 'term', 'cassiere/a'), undefined);
    assert.equal(focusTarget(null, 'term', 'back office'), undefined);
  });
});

describe('focus after a card leaves the list', () => {
  const before = ['a', 'b', 'c', 'd'];

  it('goes to the next card, or to the one before at the end of the list', () => {
    assert.equal(nextInList(before, ['a', 'c', 'd'], 'b'), 'c');
    assert.equal(nextInList(before, ['a', 'b', 'c'], 'd'), 'c');
  });

  it('skips the cards that left with it, and the ones that moved keep their place in the old order', () => {
    // The next one left too (filed in the archive at the same time): the one after it
    assert.equal(nextInList(before, ['a', 'd'], 'b'), 'd');
    // Nothing after it is still there: the nearest one before
    assert.equal(nextInList(before, ['a'], 'c'), 'a');
    // A card that moved to another group of the list (scored, in valutazione) still counts where it was
    assert.equal(nextInList(before, ['d', 'a'], 'b'), 'd');
  });

  it('has nowhere to go when the list is empty now or the card was not in it', () => {
    assert.equal(nextInList(before, [], 'b'), undefined);
    assert.equal(nextInList(before, ['a', 'b'], 'x'), undefined);
  });

  it('counts as lost on the page itself or on nothing, not on another control', () => {
    const body = {};
    assert.equal(focusLost(body, body), true);
    assert.equal(focusLost(null, body), true);
    assert.equal(focusLost({}, body), false);
  });
});

describe('page title', () => {
  it('names the section first', () => {
    assert.equal(pageTitle('Profilo'), 'Profilo · Job Radar');
  });
});

describe('activity strip', () => {
  const activity: Activity = {
    at: 0, waiting: [], searching: [], nextSearchAt: null, companies: null, transit: null,
    queue: { phase: 'working', startedAt: '2026-12-02T10:00:00.000Z', done: 142, total: 380, ready: 238, etaMs: null },
  };
  const line = activityLine(activity, true, {}, (iso) => iso.slice(11, 16))!;

  /** The button's accessible name from its content, without what aria-hidden or the CSS at this width hides */
  async function stripName(hiddenByCss: string): Promise<{ name: string; ariaLabel: string | undefined }> {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const path = new URL('../src/components/ActivityStrip.tsx', import.meta.url).href;
    const { ActivityStrip } = await import(path) as { ActivityStrip: (p: { activity: Activity; live: boolean; onOpen: () => void }) => null };
    const $ = load(renderToStaticMarkup(createElement(ActivityStrip, { activity, live: true, onOpen: () => undefined })));
    const button = $('button');
    button.find('[aria-hidden="true"]').remove();
    button.find(hiddenByCss).remove();
    return { name: button.text(), ariaLabel: button.attr('aria-label') };
  }

  it('is named by the words on screen, so a voice command that says them reaches it (WCAG 2.5.3)', async () => {
    const desktop = await stripName('.short');
    assert.equal(desktop.ariaLabel, undefined);
    assert.equal(desktop.name, `${line.text}, apri Stato`);
    // Phones show the short line (shell.css, under 32.5em)
    assert.equal((await stripName('.long')).name, `${line.short}, apri Stato`);
  });
});
