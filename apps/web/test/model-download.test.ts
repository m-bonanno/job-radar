import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { downloadDone, nextSpeed, timeLeftText } from '../src/lib/modelDownload.ts';
import type { ModelsState } from '../src/api.ts';

// Impostazioni → Modello AI while a model downloads: how long it still takes, and what is said at the end (#159)

const GB = 1e9;

describe('the time a download still takes', () => {
  it('measures the speed between readings, smoothed, and ignores a reading that went back', () => {
    const a = { received: 1 * GB, at: 0 };
    const b = { received: 1.1 * GB, at: 2000 };
    assert.equal(nextSpeed(null, a, b), 0.05 * GB);
    assert.equal(nextSpeed(0.1 * GB, a, b), 0.1 * GB * 0.7 + 0.05 * GB * 0.3);
    assert.equal(nextSpeed(0.1 * GB, b, a), 0.1 * GB);
    assert.equal(nextSpeed(null, a, a), null);
  });

  it('says it in minutes or hours, and nothing while unknown', () => {
    assert.equal(timeLeftText(1 * GB, 6.6 * GB, null), '');
    assert.equal(timeLeftText(1 * GB, 6.6 * GB, 0.05 * GB), 'circa 2 min');
    assert.equal(timeLeftText(6.5 * GB, 6.6 * GB, 0.05 * GB), 'meno di un minuto');
    assert.equal(timeLeftText(0, 6 * GB, 1e6), 'circa 1 h 40 min');
    assert.equal(timeLeftText(0, 7.2 * GB, 1e6), 'circa 2 h');
    // Days at this speed: better nothing than a number that only worries
    assert.equal(timeLeftText(0, 6.6 * GB, 1e5), '');
  });
});

describe('the end of a download', () => {
  const state = (s: Partial<ModelsState>): ModelsState => ({
    server: 'llama', off: false, answered: true, os: null, current: null, comparer: null, download: null, freeGb: 50,
    models: [{ id: 'q9', label: 'Consigliato', description: '', sizeGb: 6.6, installed: false }], ...s,
  });
  const during = state({ download: { id: 'q9', received: GB, total: 6.6 * GB } });
  const installed = [{ id: 'q9', label: 'Consigliato', description: '', sizeGb: 6.6, installed: true }];

  it('says the model is ready, and in use when it was chosen by itself', () => {
    assert.equal(downloadDone(during, state({ models: installed, current: 'q9' })), "Consigliato è pronto: l'AI inizia a valutare gli annunci.");
    assert.equal(downloadDone(during, state({ models: installed, current: 'other' })), 'Consigliato è scaricato: premi «Usa questo» per usarlo.');
  });

  it('says nothing while it goes on, after a failure or a cancel', () => {
    assert.equal(downloadDone(during, during), null);
    assert.equal(downloadDone(during, state({})), null);
    assert.equal(downloadDone(state({ download: { id: 'q9', received: 0, total: 1, error: 'rete' } }), state({ models: installed })), null);
  });
});
