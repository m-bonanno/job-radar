import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { api, ApiFailure } from '../src/api.ts';
import { listHash } from '../src/lib/nav.ts';
import { addressNeeds, chosenPosting, heldPosting, losesUnsaved, openPosting, type Drawn } from '../src/lib/openPosting.ts';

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
    const was: Drawn = { bucket: 'inbox', ids, open: 'b', held: false };
    assert.equal(heldPosting(was, ['a', 'c'], true), 'b');
    assert.equal(heldPosting(was, ['a', 'c'], false), null, 'nothing written: the next one opens');
    assert.equal(heldPosting(was, ids, true), null, 'still in the list');
    assert.equal(heldPosting({ ...was, held: true }, ['a', 'c'], false), 'b', 'once kept it stays, also when that is saved');
    for (const wide of [true, false]) assert.equal(openPosting({ ...at, wide, chosen: 'b', last: 'b', held: 'b', ids: ['a', 'c'] }), 'b');
  });
});

describe('the address and the open posting', () => {
  const here = { hash: listHash('saved', 'b'), view: 'saved', wide: true, auto: false, unsaved: false } as const;

  it('names the one chosen, in its own list only', () => {
    assert.equal(chosenPosting(here), 'b');
    assert.equal(chosenPosting({ ...here, wide: false }), 'b');
    assert.equal(chosenPosting({ ...here, view: 'inbox' }), null, 'another list is about to open');
    assert.equal(chosenPosting({ ...here, hash: listHash('saved') }), null);
  });

  it('brings no sheet over the list when a window with a posting that opened by itself becomes narrow, unless one writes in it', () => {
    assert.equal(chosenPosting({ ...here, auto: true }), 'b');
    assert.equal(chosenPosting({ ...here, auto: true, wide: false }), null);
    assert.equal(chosenPosting({ ...here, auto: true, wide: false, unsaved: true }), 'b');
  });

  it('follows the one open beside the list, and forgets the one whose sheet closed because it left the list', () => {
    assert.equal(addressNeeds({ wide: true, chosen: 'b', shown: 'c' }), 'follow');
    assert.equal(addressNeeds({ wide: true, chosen: null, shown: 'a' }), 'follow');
    assert.equal(addressNeeds({ wide: false, chosen: 'b', shown: null }), 'leave');
    for (const [wide, chosen, shown] of [[true, 'b', 'b'], [false, 'b', 'b'], [false, null, null], [true, null, null]] as const) {
      assert.equal(addressNeeds({ wide, chosen, shown }), null);
    }
  });

  it('asks before «Indietro» or «Avanti» throw away what isn\'t saved', () => {
    const step = { next: null, shown: 'b', wide: false, auto: false, unsaved: true };
    assert.ok(losesUnsaved(step), 'the sheet closes');
    assert.ok(losesUnsaved({ ...step, next: 'a' }), 'another posting');
    assert.ok(losesUnsaved({ ...step, next: 'a', wide: true }), 'another posting, beside the list');
    assert.ok(losesUnsaved({ ...step, next: 'b', auto: true }), 'the same one, that no longer has a sheet');
    assert.ok(!losesUnsaved({ ...step, next: 'b' }), 'it stays');
    assert.ok(!losesUnsaved({ ...step, wide: true }), 'beside the list it stays, whatever the address says');
    assert.ok(!losesUnsaved({ ...step, unsaved: false }));
  });
});

describe('a link to a posting', () => {
  it('is gone only when the server says it isn\'t there, not when it doesn\'t answer (#313)', async () => {
    const { fetch } = globalThis;
    const code = (answer: () => Promise<Response>) => {
      globalThis.fetch = answer;
      return api.match('p', 'a').catch((err) => (err instanceof ApiFailure ? err.status : 'no answer'));
    };
    try {
      assert.equal(await code(async () => Response.json({ error: 'Non trovato.' }, { status: 404 })), 404);
      assert.equal(await code(async () => Response.json({}, { status: 503 })), 503);
      assert.equal(await code(() => Promise.reject(new TypeError('Failed to fetch'))), 'no answer');
      const cut = new ReadableStream({ pull: (c) => c.error(new TypeError('network error')) });
      assert.equal(await code(async () => new Response(cut)), 'no answer', 'cut half-way: not an empty answer');
      assert.equal(await code(async () => new Response('<h1>Bad gateway</h1>', { status: 502 })), 502);
    } finally {
      globalThis.fetch = fetch;
    }
  });
});
