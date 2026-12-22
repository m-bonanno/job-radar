import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { register } from 'node:module';
import { load } from 'cheerio';
import { fadesAfter } from '../src/hooks/useAction.ts';

register('./tsx-loader.ts', import.meta.url);

// The message under a button (useAction): a good result may fade, an error stays to be read (#164)

describe('how long an action\'s message stays', () => {
  it('a good result goes after the time asked, an error stays until the next try', () => {
    assert.equal(fadesAfter({ ok: true, text: 'Salvato.' }, 4000), 4000);
    assert.equal(fadesAfter({ ok: true, text: 'Salvato.' }), undefined);
    assert.equal(fadesAfter({ ok: false, text: 'CV salvato, ma non contiene testo leggibile.' }, 4000), undefined);
    assert.equal(fadesAfter(undefined, 4000), undefined);
  });
});

// A failure says what happened in plain words; the error as it came stays folded under «Dettagli tecnici» (#160)
describe('a failed action\'s message', () => {
  async function render(msg: object) {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { StatusText } = await import('../src/components/Status.tsx');
    return load(renderToStaticMarkup(createElement(StatusText, { msg } as never)));
  }

  it('folds the error as it came under «Dettagli tecnici»', async () => {
    const $ = await render({ ok: false, text: 'Telegram non ha accettato il messaggio.', detail: 'Telegram: Bad Request: chat not found' });
    assert.equal($('[role="status"]').text(), 'Telegram non ha accettato il messaggio.');
    assert.equal($('details.tech-details summary').text(), 'Dettagli tecnici');
    assert.equal($('details.tech-details code').text(), 'Telegram: Bad Request: chat not found');
    assert.equal($('details').attr('open'), undefined);
  });

  it('has «Stato» as a link when it says to check there', async () => {
    const $ = await render({ ok: false, text: "L'AI non è pronta: controlla in Stato" });
    assert.equal($('[role="status"]').text(), "L'AI non è pronta: controlla in Stato");
    assert.equal($('[role="status"] button.link').text(), 'Stato');
    assert.equal((await render({ ok: false, text: 'Profilo non trovato.' }))('button').length, 0);
  });

  it('has nothing to fold without one', async () => {
    assert.equal((await render({ ok: false, text: 'Profilo non trovato.' }))('details').length, 0);
  });
});
