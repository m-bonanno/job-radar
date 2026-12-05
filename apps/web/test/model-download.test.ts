import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { downloadDone, firstModel, modelName, nextSpeed, timeLeftText } from '../src/lib/modelDownload.ts';
import type { ModelChoice, ModelsState } from '../src/api.ts';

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

describe('the models offered', () => {
  const model = (id: string, extra: Partial<ModelChoice> = {}) =>
    ({ id, label: id, description: '', sizeGb: 1, installed: false, ...extra }) as ModelChoice;

  it('are named by what they are for, with the model itself muted', () => {
    assert.deepEqual(modelName('Consigliato (Qwen3.5 9B)'), { name: 'Consigliato', detail: 'Qwen3.5 9B' });
    assert.deepEqual(modelName('Preciso (Qwen3.5 9B, alta qualità)'), { name: 'Preciso', detail: 'Qwen3.5 9B, alta qualità' });
    assert.deepEqual(modelName('qwen3:8b'), { name: 'qwen3:8b', detail: null });
  });

  it('put the recommended one first while nothing is downloaded, and all of them alike after', () => {
    const list = [model('light'), model('rec', { recommended: true }), model('big')];
    assert.equal(firstModel(list)?.id, 'rec');
    assert.equal(firstModel([model('a'), model('b')])?.id, 'a');
    assert.equal(firstModel([model('light', { installed: true }), model('rec', { recommended: true })]), undefined);
  });
});
