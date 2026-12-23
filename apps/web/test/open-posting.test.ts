import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { openPosting } from '../src/lib/openPosting.ts';

// Which posting is open beside the list, or in the sheet over it (#313)
const ids = ['a', 'b', 'c'];
const at = { wide: true, chosen: null, last: null, held: null, before: ids, ids };

describe('the open posting', () => {
  it('is the first of the list beside it, and nothing on a narrow screen until one is chosen', () => {
    assert.equal(openPosting(at), 'a');
    assert.equal(openPosting({ ...at, wide: false }), null);
    assert.equal(openPosting({ ...at, wide: false, last: 'b' }), null, 'closed stays closed');
    for (const wide of [true, false]) assert.equal(openPosting({ ...at, wide, chosen: 'c', last: 'b' }), 'c');
    assert.equal(openPosting({ ...at, ids: [], before: [] }), null);
  });

  it('stays the same one while the list changes around it', () => {
    assert.equal(openPosting({ ...at, last: 'b', ids: ['new', 'a', 'b', 'c'] }), 'b');
  });

  it('gives its place to the next one once it leaves the list, to the one before at the end', () => {
    assert.equal(openPosting({ ...at, chosen: 'b', last: 'b', ids: ['a', 'c'] }), 'c');
    assert.equal(openPosting({ ...at, chosen: 'c', last: 'c', ids: ['a', 'b'] }), 'b');
    assert.equal(openPosting({ ...at, chosen: 'b', last: 'b', ids: ['x', 'y'] }), 'x', 'another list: its first');
    assert.equal(openPosting({ ...at, wide: false, chosen: 'b', last: 'b', ids: ['a', 'c'] }), null, 'the list comes back');
  });

  it('is the first when the address names one that is not in the list', () => {
    assert.equal(openPosting({ ...at, chosen: 'gone', before: [] }), 'a');
    assert.equal(openPosting({ ...at, wide: false, chosen: 'gone', before: [] }), null);
  });

  it('stays, also out of the list, while something is being written in it', () => {
    for (const wide of [true, false]) assert.equal(openPosting({ ...at, wide, chosen: 'b', last: 'b', held: 'b', ids: ['a', 'c'] }), 'b');
  });
});
