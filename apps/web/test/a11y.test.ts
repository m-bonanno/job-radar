import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { focusLost, focusTarget, nextInList, pageTitle } from '../src/lib/a11y.ts';

// Accessibility of the web UI: its pure helpers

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
