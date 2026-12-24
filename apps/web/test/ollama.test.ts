import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { OLLAMA_DOWNLOAD, OLLAMA_LINUX_INSTALL, ollamaSteps, openStep, retryMessage } from '../src/lib/ollama.ts';
import type { ModelsState } from '../src/api.ts';
import { folded } from './render.ts';

// Impostazioni → Modello AI while Ollama doesn't answer (#113): how to install and open it on the system Job Radar
// runs on (lib/ollama.ts), and the guide rendered to HTML (tsx-loader.ts)
register('./tsx-loader.ts', import.meta.url);

async function guide(os: ModelsState['os'], more: Partial<Pick<ModelsState, 'answered' | 'download' | 'ownAi'>> = {}) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('./markup.ts');
  const { OllamaGuide } = await import('../src/status/ModelSettings.tsx');
  const state = { os, answered: false, download: null, ownAi: false, ...more };
  return load(renderToStaticMarkup(createElement(OllamaGuide, {
    state, retry: () => undefined, cancel: () => undefined, own: () => undefined, busy: false,
  })));
}

const off = (s: Partial<ModelsState> = {}): ModelsState => ({
  server: 'ollama', off: true, answered: false, os: 'linux', models: [], current: null, aiOff: false, comparer: null, download: null, freeGb: null, ownAi: false, ...s,
});

describe('the steps to install Ollama', () => {
  it('fit each system: the download page on Windows and Mac, the install command on Linux', () => {
    const text = (os: ModelsState['os']) => ollamaSteps(os).map((s) => s.text).join(' ');
    assert.match(text('windows'), /OllamaSetup\.exe.*non servono i permessi di amministratore/);
    assert.match(text('mac'), /macOS 14.*Applicazioni/);
    assert.equal(ollamaSteps('windows')[0].link, true);
    assert.equal(ollamaSteps('mac')[0].link, true);
    assert.deepEqual(ollamaSteps('linux').map((s) => s.command).filter(Boolean), [OLLAMA_LINUX_INSTALL, 'sudo apt install curl']);
    assert.match(text('linux'), /Ctrl\+Maiusc\+V.*Invio.*non si vede/);
    assert.ok(ollamaSteps('linux').every((s) => !s.link));
  });

  it('say how to open it once it answered here before', () => {
    assert.match(openStep('windows').text, /menu Start/);
    assert.match(openStep('mac').text, /Applicazioni/);
    assert.equal(openStep('linux').command, 'sudo systemctl start ollama');
    assert.doesNotMatch(openStep(null).text, /Windows|Mac|terminale/);
  });

  it('are general where the system is not known (in a container or WSL, whose host may be another)', () => {
    const steps = ollamaSteps(null);
    assert.equal(steps[0].link, true);
    assert.doesNotMatch(steps.map((s) => s.text).join(' '), /Windows|Mac|terminale/);
  });
});

describe('«Riprova»', () => {
  it('says it still doesn\'t answer, after installing or after opening it', () => {
    assert.deepEqual(retryMessage(off()), { ok: false, text: "Ollama non risponde ancora: se l'hai appena installato, aspetta qualche secondo e riprova." });
    assert.match(retryMessage(off({ answered: true })).text, /se l'hai appena aperto/);
  });

  it('says what comes next only when no model is in use', () => {
    assert.deepEqual(retryMessage(off({ off: false, answered: true })), { ok: true, text: 'Ollama risponde: ora scarica il modello consigliato.' });
    assert.deepEqual(retryMessage(off({ off: false, answered: true, current: 'qwen3.5:9b-q4_K_M' })), { ok: true, text: 'Ollama risponde.' });
  });
});

describe('the guide on the page', () => {
  it('links Ollama\'s own page in a new tab, without telling it where it came from', async () => {
    const $ = await guide('windows');
    const link = $(`a[href="${OLLAMA_DOWNLOAD}"]`);
    assert.equal(link.length, 1);
    assert.equal(link.attr('target'), '_blank');
    assert.equal(link.attr('rel'), 'noreferrer');
    assert.match($.text(), /Ollama non risponde/);
  });

  it('ends with «Riprova», and gives the Linux command to copy', async () => {
    const $ = await guide('linux');
    assert.equal($('ol code').first().text(), OLLAMA_LINUX_INSTALL);
    assert.match($('ol button').first().text(), /Copia/);
    assert.match($('ol li').last().text(), /premi «Riprova», poi scarica il modello consigliato/);
    assert.equal($('button[data-variant]').last().text(), 'Riprova');
    assert.equal($('a').length, 0);
  });

  it('leads with opening Ollama once it answered here before, the install steps folded away', async () => {
    const $ = await guide('windows', { answered: true });
    assert.match($.text(), /installato ma ora non risponde/);
    assert.match($('ol').first().text(), /menu Start/);
    assert.match(folded($, 'Non è più installato?').panel.find('ol').text(), /OllamaSetup\.exe/);
  });

  it('offers Job Radar\'s own AI where the app has one', async () => {
    const buttons = async (ownAi: boolean) => {
      const $ = await guide('windows', { answered: true, ownAi });
      return $('button[data-variant]').map((_, b) => $(b).text()).get();
    };
    assert.deepEqual(await buttons(true), ['Riprova', "Usa l'AI di Job Radar"]);
    assert.deepEqual(await buttons(false), ['Riprova']);
  });

  it('can stop a download that was running', async () => {
    const running = await guide('mac', { download: { id: 'qwen3.5:9b-q4_K_M', received: 1, total: 2 } });
    assert.deepEqual(running('button[data-variant]').map((_, b) => running(b).text()).get(), ['Riprova', 'Annulla il download']);
    const failed = await guide('mac', { download: { id: 'qwen3.5:9b-q4_K_M', received: 1, total: 2, error: 'x' } });
    assert.deepEqual(failed('button[data-variant]').map((_, b) => failed(b).text()).get(), ['Riprova']);
  });
});
