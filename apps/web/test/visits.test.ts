import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { markOpened, startVisit, touchVisit, wasOpened } from '../src/lib/visits.ts';

// "New since your last visit" (lib/visits.ts): kept in the browser's localStorage, here a map in memory

const MIN = 60_000;
const T0 = Date.parse('2026-12-03T08:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

/** Replaces a global of the browser (localStorage, document) for one test */
function setGlobal(name: string, value: unknown): void {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

let store: Map<string, string>;

beforeEach(() => {
  store = new Map();
  setGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
  });
  mock.timers.enable({ apis: ['Date'], now: T0 });
});

afterEach(() => {
  mock.timers.reset();
  Reflect.deleteProperty(globalThis, 'localStorage');
  Reflect.deleteProperty(globalThis, 'document');
});

describe('visits', () => {
  it('marks nothing as new on the first visit in this browser', () => {
    assert.equal(startVisit('p'), null);
    assert.equal(store.size, 1);
  });

  it('after half an hour away, marks as new what came after the list was last open', () => {
    startVisit('p');
    mock.timers.tick(20 * MIN);
    touchVisit('p');
    mock.timers.tick(31 * MIN);
    assert.equal(startVisit('p'), iso(T0 + 20 * MIN));
  });

  it('keeps the same jobs new on a reload or a quick look away', () => {
    startVisit('p');
    mock.timers.tick(2 * 60 * MIN);
    const since = startVisit('p');
    assert.equal(since, iso(T0));
    mock.timers.tick(10 * MIN);
    assert.equal(startVisit('p'), since);
    // Exactly half an hour: still the same visit
    mock.timers.tick(30 * MIN);
    assert.equal(startVisit('p'), since);
  });

  it('goes on while the list is open and in view, not while the page is in the background', () => {
    startVisit('p');
    mock.timers.tick(25 * MIN);
    setGlobal('document', { visibilityState: 'hidden' });
    touchVisit('p');
    mock.timers.tick(10 * MIN);
    // The last time in view was the start: 35 minutes ago, a new visit
    assert.equal(startVisit('p'), iso(T0));
    setGlobal('document', { visibilityState: 'visible' });
    mock.timers.tick(25 * MIN);
    touchVisit('p');
    mock.timers.tick(10 * MIN);
    assert.equal(startVisit('p'), iso(T0));
  });

  it('keeps each profile its own visits', () => {
    startVisit('a');
    mock.timers.tick(60 * MIN);
    assert.equal(startVisit('b'), null);
    assert.equal(startVisit('a'), iso(T0));
  });

  it('marks nothing as new, and breaks nothing, when the storage is blocked or holds something else', () => {
    for (const held of ['not json', '{"since":"2026-12-01T08:00:00.000Z"}']) {
      setGlobal('localStorage', { getItem: () => held, setItem: () => undefined });
      assert.equal(startVisit('p'), null, held);
    }
    setGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('SecurityError');
      },
    });
    assert.equal(startVisit('p'), null);
    assert.doesNotThrow(() => touchVisit('p'));
  });
});

// The postings opened from their card (#248): the card keeps «Hai mandato il CV?» after a reload
describe('the postings opened from their card', () => {
  it('are remembered per profile, in this browser', () => {
    assert.equal(wasOpened('a', 'j1'), false);
    markOpened('a', 'j1');
    assert.equal(wasOpened('a', 'j1'), true);
    assert.equal(wasOpened('b', 'j1'), false);
    markOpened('a', 'j1');
    assert.deepEqual(JSON.parse(store.get('job-radar:opened:a')!), ['j1'], 'once each');
  });

  it('keep only the newest 300', () => {
    for (let i = 0; i < 301; i++) markOpened('a', `j${i}`);
    assert.equal(wasOpened('a', 'j0'), false);
    assert.equal(wasOpened('a', 'j1'), true);
    assert.equal(wasOpened('a', 'j300'), true);
  });

  it('break nothing when the storage is blocked or holds something else', () => {
    setGlobal('localStorage', { getItem: () => 'not json', setItem: () => undefined });
    assert.equal(wasOpened('a', 'j1'), false);
    setGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('SecurityError');
      },
    });
    assert.equal(wasOpened('a', 'j1'), false);
    assert.doesNotThrow(() => markOpened('a', 'j1'));
  });
});
