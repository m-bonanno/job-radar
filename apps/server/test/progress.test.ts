import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addSample, estimateMs, LINGER_MS, parseSamples, queueView, reconcile, type Round } from '../src/progress.ts';

const T = 1_700_000_000_000;

describe('rounds of AI work', () => {
  it('start when postings are ready, counting the ones coming back soon', () => {
    assert.equal(reconcile(null, { ready: 0, soon: 3 }, T), null);
    const r = reconcile(null, { ready: 10, soon: 2 }, T)!;
    assert.deepEqual(queueView(r, { ready: 10, soon: 2 }, false, []), {
      phase: 'working', startedAt: new Date(T).toISOString(), done: 0, total: 12, ready: 10, etaMs: null,
    });
  });

  it('grow with new postings, and a posting put aside for a while neither advances nor restarts the round', () => {
    const r: Round = { startedAt: T, done: 4, emptySince: null };
    assert.equal(queueView(r, { ready: 6, soon: 0 }, false, []).total, 10);
    // 5 new ones arrive
    assert.equal(queueView(r, { ready: 11, soon: 0 }, false, []).total, 15);
    // One is put aside for a few minutes: same total, same done
    const v = queueView(reconcile(r, { ready: 10, soon: 1 }, T)!, { ready: 10, soon: 1 }, false, []);
    assert.equal(v.total, 15);
    assert.equal(v.done, 4);
  });

  it('wait while postings come back soon, show "done" for a while, then close', () => {
    let r: Round | null = { startedAt: T, done: 9, emptySince: null };
    r = reconcile(r, { ready: 0, soon: 1 }, T);
    assert.equal(queueView(r, { ready: 0, soon: 1 }, false, []).phase, 'waiting');
    r = reconcile(r, { ready: 0, soon: 0 }, T + 1000);
    const done = queueView(r, { ready: 0, soon: 0 }, false, []);
    assert.equal(done.phase, 'done');
    assert.equal(done.done, done.total);
    // Work arriving within the linger continues the same round
    const again = reconcile(r, { ready: 2, soon: 0 }, T + 2000)!;
    assert.equal(again.startedAt, T);
    assert.equal(reconcile(r, { ready: 0, soon: 0 }, T + LINGER_MS + 5000), null);
  });

  it('freeze the estimate while the AI does not answer', () => {
    const r: Round = { startedAt: T, done: 2, emptySince: null };
    const v = queueView(r, { ready: 5, soon: 0 }, true, [6000, 6000, 6000]);
    assert.equal(v.phase, 'llm-down');
    assert.equal(v.etaMs, null);
  });
});

describe('time estimate', () => {
  it('uses the median, ignoring one slow posting, and needs 3 samples', () => {
    assert.equal(estimateMs([6000, 6000], 10), null);
    assert.equal(estimateMs([60_000, 6000, 5000, 7000], 10), 65_000);
  });

  it('keeps the latest 15 durations', () => {
    let s: number[] = [];
    for (let i = 0; i < 20; i++) s = addSample(s, i);
    assert.equal(s.length, 15);
    assert.equal(s[0], 5);
  });

  it('reads back the durations saved before a restart, dropping anything unreadable', () => {
    const saved = Array.from({ length: 20 }, (_, i) => i * 1000);
    assert.deepEqual(parseSamples(JSON.stringify(saved)), saved.slice(-15));
    assert.equal(estimateMs(parseSamples(JSON.stringify([6000, 5000, 7000])), 2), 12_000);
    assert.deepEqual(parseSamples(JSON.stringify([5000, 'x', null, -1, 6000])), [5000, 6000]);
    assert.deepEqual(parseSamples('{"a":1}'), []);
    assert.deepEqual(parseSamples('not json'), []);
    assert.deepEqual(parseSamples(undefined), []);
  });
});
