import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { aiLine, allGoodFacts, RESTORE_STEPS, speedLine, steps, telegramLine, updateStep } from '../src/lib/statusPage.ts';

register('./tsx-loader.ts', import.meta.url);

// «Stato»: the AI still to install is a step with its button, not a breakdown; Telegram is connected when the profile's
// alerts have somewhere to go, the private chat with the bot included

const profile = (chatId?: string) => ({ name: 'Alex Prova', notify: { telegram: true, minScore: 60, ...(chatId && { chatId }) } });

describe('the AI in Stato', () => {
  it('is a step to take, amber, with the way to Impostazioni → «Modello AI»', () => {
    const ollama = aiLine('setup', 'no-ollama');
    assert.equal(ollama.tone, 'mid');
    assert.match(ollama.text, /^Da installare: manca Ollama/);
    assert.deepEqual(ollama.action, { label: "Installa l'AI", tab: 'settings', section: 'modello' });
    const model = aiLine('setup', 'no-model');
    assert.match(model.text, /manca il modello/);
    assert.equal(model.action?.label, 'Scarica il modello');
  });

  it('is red only when it stopped answering, with no button (it retries by itself)', () => {
    assert.deepEqual(aiLine('down', null), { tone: 'bad', text: 'Non risponde: riprovo da solo' });
    assert.equal(aiLine('ready', null).tone, 'good');
    assert.equal(aiLine('working', null).tone, 'mid');
  });
});

describe('«Da completare» at the top of Stato', () => {
  it('lists the AI to install and every source off as steps, each with its button, and nothing once done', () => {
    const both = steps('setup', 'no-ollama', false);
    assert.deepEqual(both.map((l) => l.action?.section), ['modello', 'fonti']);
    assert.match(both[0]!.text, /senza AI gli annunci si trovano ma non si valutano/);
    assert.equal(both[1]!.text, 'Nessuna fonte di annunci è accesa, quindi Job Radar non cerca niente.');
    assert.deepEqual(steps('ready', null, true), []);
    // Down after it was installed is a problem («Cosa non funziona»), not a step
    assert.deepEqual(steps('down', null, true), []);
  });
});

describe('a newer version at the top of Stato (#160)', () => {
  it('is a step with the way to «Aggiornamenti», saying it shows how (#248), and nothing without one', () => {
    assert.deepEqual(updateStep('1.4.0'), {
      tone: 'mid', text: 'È uscita la versione 1.4.0 di Job Radar.',
      action: { label: 'Come aggiornare', tab: 'status', section: 'aggiornamenti' },
    });
    assert.equal(updateStep(null), null);
  });
});

describe('Telegram in Stato', () => {
  const t = (token: boolean, configured: boolean) => ({ token, configured });

  it('is connected when the alerts go to the private chat with the bot, without a channel in Impostazioni', () => {
    const line = telegramLine(t(true, false), profile('123456789'));
    assert.equal(line.tone, 'good');
    assert.equal(line.text, 'Collegato: gli avvisi di Alex Prova arrivano nella chat privata con il bot.');
    assert.equal(telegramLine(t(true, false), profile('@canale_prova')).text, 'Collegato: gli avvisi di Alex Prova arrivano nel canale scelto nel Profilo.');
    assert.deepEqual(telegramLine(t(true, true), profile()), { tone: 'good', text: 'Collegato' });
  });

  it('says what is missing, with the way there: the bot in Impostazioni, the chat in the Profilo', () => {
    const none = telegramLine(t(false, false), profile());
    assert.deepEqual([none.tone, none.action?.section], ['', 'telegram']);
    const nowhere = telegramLine(t(true, false), profile());
    assert.equal(nowhere.tone, 'mid');
    assert.deepEqual(nowhere.action, { label: 'Scegli dove nel Profilo', tab: 'profile', section: 'avvisi' });
    assert.deepEqual(telegramLine(t(true, false)).action?.section, 'telegram');
  });
});

describe('a short password for the other devices (#168)', () => {
  it('is a step to take, with where to change it and no button (it is in the .env file)', () => {
    const [step] = steps('ready', null, true, true);
    assert.equal(step?.tone, 'mid');
    // Plain words first, the setting and the file as an aside (#248)
    assert.match(step!.text, /almeno 10 caratteri nel file delle impostazioni \(UI_PASSWORD nel file \.env\)/);
    assert.equal(step?.action, undefined);
    assert.deepEqual(steps('ready', null, true), []);
  });

  it('in the desktop app, names no setting: «Dal telefono», a button in its window, the computer elsewhere', () => {
    const [step] = steps('ready', null, true, true, 'window');
    assert.equal(step?.text, 'La password per entrare dal telefono è corta: scegline una di almeno 10 caratteri.');
    assert.deepEqual(step?.action, { label: 'Cambiala', tab: 'settings', section: 'telefono' });
    const [phone] = steps('ready', null, true, true, 'elsewhere');
    assert.match(phone!.text, /dal computer di Job Radar, in Impostazioni → Dal telefono\.$/);
    assert.equal(phone?.action, undefined);
    for (const s of [step, phone]) assert.doesNotMatch(s!.text, /UI_PASSWORD|\.env/);
  });
});

describe('«Tutto funziona» (#248)', () => {
  const NOW = Date.parse('2026-12-07T10:00:00Z');
  it('says what it is made of: the last search, the AI and the alerts', () => {
    assert.equal(allGoodFacts('2026-12-07T09:55:00Z', 'ready', true, NOW), 'Ultima ricerca 5 min fa · AI pronta · avvisi attivi');
    assert.equal(allGoodFacts('2026-12-07T09:59:50Z', 'working', false, NOW), 'Ultima ricerca un momento fa · AI al lavoro');
    assert.equal(allGoodFacts(null, 'ready', false, NOW), 'AI pronta');
  });
});

describe('going back to a backup (#248)', () => {
  it('has the database\'s two side files deleted too: left there, they would be laid over the older copy', () => {
    assert.match(RESTORE_STEPS, /spegni Job Radar.*job-radar\.db .*cancella i file job-radar\.db-wal e job-radar\.db-shm.*riaccendilo/);
  });
});

describe('the AI\'s speed in Stato (#248)', () => {
  it('is a plain line until it takes over a minute a posting, then amber with the way to a lighter model', () => {
    assert.deepEqual(speedLine(null), { tone: '', text: 'La velocità si vede dopo i primi annunci.' });
    assert.deepEqual(speedLine(42_000), { tone: '', text: 'Circa 42 secondi per annuncio.' });
    assert.deepEqual(speedLine(75_000), {
      tone: 'mid', text: 'Lento: circa 75 secondi per annuncio.',
      action: { label: 'Prova un modello più leggero', tab: 'settings', section: 'modello' },
    });
  });
});

describe('«Cosa non funziona» (#160)', () => {
  it('says each problem in plain words, with the button to where it is fixed and the error folded', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { Problems } = await import('../src/status/StatusView.tsx');
    const $ = load(renderToStaticMarkup(createElement(Problems, {
      go: () => undefined,
      problems: [
        { text: 'freehire: nessuna ricerca riuscita da 25 ore.', detail: 'segretario: HTTP 500', action: { label: 'Apri le fonti', section: 'fonti' } },
        { text: 'Spazio su disco quasi finito: 1,4 GB liberi.' },
      ],
    })));
    const [first, second] = $('li').toArray().map((li) => $(li));
    assert.equal(first!.find('button').text(), 'Apri le fonti');
    assert.equal(first!.find('details summary').text(), 'Dettagli tecnici');
    assert.equal(first!.find('details code').text(), 'segretario: HTTP 500');
    assert.equal(second!.find('button, details').length, 0);
  });
});
