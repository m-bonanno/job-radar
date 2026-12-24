import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { downloadDone, firstModel, isSlow, lighterModel, modelName, nextSpeed, speedText, timeLeftText } from '../src/lib/modelDownload.ts';
import type { ModelChoice, ModelsState } from '../src/api.ts';

// Impostazioni → Modello AI while a model downloads: how long it still takes, and what is said at the end (#159); its
// bar, which the timetables and the new version have too, rendered to HTML (tsx-loader.ts)
register('./tsx-loader.ts', import.meta.url);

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

describe('the bar of a download', () => {
  it('has its value, and how far it is in the same words for the eye and for a screen reader (#315)', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { DownloadBar } = await import('../src/components/DownloadBar.tsx');
    const bar = (percent: number, text?: string) => {
      const b = load(renderToStaticMarkup(createElement(DownloadBar, { label: 'Download di Leggero', percent, text })))('[role=progressbar]');
      return [b.attr('aria-label'), b.attr('aria-valuenow'), b.attr('aria-valuetext'), b.children('span:not([role])').text()];
    };
    assert.deepEqual(bar(25, '1,7 GB di 6,6 GB'), ['Download di Leggero', '25', '1,7 GB di 6,6 GB', '1,7 GB di 6,6 GB']);
    assert.deepEqual(bar(40), ['Download di Leggero', '40', '40%', '40%']);
    assert.equal(bar(104, 'quasi')[1], '100', 'never past its end');
  });
});

describe('the end of a download', () => {
  const state = (s: Partial<ModelsState>): ModelsState => ({
    server: 'llama', off: false, answered: true, os: null, current: null, aiOff: false, comparer: null, download: null, freeGb: 50, ownAi: false,
    models: [{ id: 'q9', label: 'Equilibrato', description: '', sizeGb: 6.6, installed: false }], ...s,
  });
  const during = state({ download: { id: 'q9', received: GB, total: 6.6 * GB } });
  const installed = [{ id: 'q9', label: 'Equilibrato', description: '', sizeGb: 6.6, installed: true }];

  it('says the model is ready, and in use when it was chosen by itself', () => {
    assert.equal(downloadDone(during, state({ models: installed, current: 'q9' })), "Equilibrato è pronto: l'AI inizia a valutare gli annunci.");
    assert.equal(downloadDone(during, state({ models: installed, current: 'other' })), 'Equilibrato è scaricato: premi «Usa questo» per usarlo.');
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
    assert.deepEqual(modelName('Equilibrato (Qwen3.5 9B)'), { name: 'Equilibrato', detail: 'Qwen3.5 9B' });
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

describe('the AI\'s time on this computer (#370)', () => {
  const model = (id: string, sizeGb: number, extra: Partial<ModelChoice> = {}): ModelChoice =>
    ({ id, label: `${id} (Qwen)`, description: '', sizeGb, installed: false, ...extra });
  const offered = [model('Leggero', 2.7), model('Equilibrato', 6.6, { installed: true }), model('a-mano', 0.5, { custom: true, installed: true })];

  it('is said in seconds, then in minutes, and is slow over three of them', () => {
    assert.deepEqual([400, 1000, 8400, 89_000, 100_000, 250_000].map(speedText), ['1 secondo', '1 secondo', '8 secondi', '89 secondi', '2 minuti', '4 minuti']);
    assert.deepEqual([null, 180_000, 181_000].map(isSlow), [false, false, true]);
  });

  it('sends to the lightest model first, unless it is the one in use or lighter still', () => {
    assert.equal(lighterModel(offered, 'Equilibrato')?.id, 'Leggero');
    assert.equal(lighterModel(offered, 'Leggero'), undefined);
    assert.equal(lighterModel(offered, 'a-mano'), undefined);
    assert.equal(lighterModel(offered, null), undefined);
  });

  it('shows what can be done: the lighter model alone, then the internet and no scores', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('./markup.ts');
    const { SlowAi } = await import('../src/status/ModelSettings.tsx');
    const none = () => undefined;
    const notice = (lighter?: ModelChoice) => load(renderToStaticMarkup(createElement(SlowAi, {
      msPerPosting: 250_000, lighter, busy: false, onLighter: none, onOff: none, go: none,
    })));
    let $ = notice(offered[0]);
    assert.equal($('h3').text(), 'È lenta: circa 4 minuti per annuncio');
    assert.deepEqual($('button, a').map((_, b) => $(b).text()).get(), ['Scarica «Leggero» · 2,7 GB']);
    assert.equal(notice({ ...offered[0]!, installed: true })('button').text(), 'Usa «Leggero»');
    $ = notice();
    assert.deepEqual($('button, a').map((_, b) => $(b).text()).get(), ["Usa un'AI su internet", 'Vai avanti senza punteggi']);
    assert.equal($('a').attr('href'), '#profilo/ai');
  });
});
