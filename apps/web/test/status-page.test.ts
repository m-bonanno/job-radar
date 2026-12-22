import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { ActivityLine } from '../../../shared/activity.ts';
import type { Profile, SourceHealth, SourceId, SourceStatus, Status, StatusProblem } from '../src/api.ts';
import { SOURCE_LABEL } from '../src/lib/constants.ts';
import {
  aiLine, allGoodFacts, RESTORE_STEPS, sourcesLine, speedLine, steps, telegramLine, updateStep,
} from '../src/lib/statusPage.ts';

register('./tsx-loader.ts', import.meta.url);

// «Stato»: the AI still to install is a step with its button, not a breakdown; Telegram is connected when the profile's
// alerts have somewhere to go, the private chat with the bot included; and what is wrong is said once (#311)

const profile = (chatId?: string) => ({ name: 'Alex Prova', notify: { telegram: true, minScore: 60, ...(chatId && { chatId }) } });

const AI_DOWN: StatusProblem = {
  text: "L'AI non risponde da 45 minuti: 12 annunci aspettano la valutazione.", action: { label: 'Apri Modello AI', section: 'modello' },
};

describe('the AI in Stato', () => {
  it('is red only when it stopped answering, with no button (it retries by itself)', () => {
    assert.deepEqual(aiLine('down', [], []), { tone: 'bad', text: 'Non risponde: riprovo da solo' });
    assert.equal(aiLine('ready', [], [])?.tone, 'good');
    assert.equal(aiLine('working', [], [])?.tone, 'mid');
  });

  it('leaves out what is said over it: a step to take, a problem, the postings «Adesso» is on', () => {
    assert.equal(aiLine('setup', [], []), null);
    assert.equal(aiLine('down', [AI_DOWN], []), null);
    assert.equal(aiLine('down', [], [{ id: 'queue' } as ActivityLine]), null);
  });
});

describe('«Da completare» at the top of Stato', () => {
  it('lists the AI to install and every source off as steps, each with its button, and nothing once done', () => {
    const both = steps('setup', 'no-ollama', false);
    assert.deepEqual(both.map((l) => l.action?.section), ['modello', 'fonti']);
    assert.match(both[0]!.text, /^Manca Ollama.*senza AI gli annunci si trovano ma non si valutano/);
    assert.deepEqual(steps('setup', 'no-model', true)[0]!.action, { label: 'Scarica il modello', tab: 'settings', section: 'modello' });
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

const source = (id: SourceId, state: SourceHealth['state'] = 'off'): SourceStatus => ({
  id, label: SOURCE_LABEL[id]!, enabled: state !== 'off' && state !== 'nokey', running: state === 'searching', pollMinutes: 60,
  lastRunAt: '2026-12-07T09:20:00Z', lastOkAt: null, lastError: null, fitsWeek: 3, pausedUntil: null, nextRunAt: null,
  health: { state, label: state, note: null },
});
const JOOBLE_DOWN: StatusProblem = { text: 'Jooble: nessuna ricerca riuscita da 26 ore.', action: { label: 'Apri le fonti', section: 'fonti' } };

describe('the sources in Stato (#311)', () => {
  it('are one line: the ones that don\'t work, else how many are on; none on is a step of its own', () => {
    assert.deepEqual(sourcesLine([source('freehire', 'ok'), source('jooble', 'paused'), source('adzuna', 'nokey')], []), { tone: 'good', text: '2 accese su 3.' });
    assert.deepEqual(sourcesLine([source('freehire', 'ok'), source('jooble', 'failing')], []), { tone: 'bad', text: 'Jooble non funziona.' });
    assert.equal(sourcesLine((['freehire', 'jooble', 'adzuna'] as const).map((id) => source(id, 'failing')), [])?.text, 'freehire, Jooble e Adzuna non funzionano.');
    assert.equal(sourcesLine([source('freehire'), source('jooble', 'nokey')], []), null);
  });

  it('don\'t say again one that is a problem already, nor in green that all is well', () => {
    assert.deepEqual(sourcesLine([source('freehire', 'ok'), source('jooble', 'failing')], [JOOBLE_DOWN]), { tone: '', text: '2 accese su 2.' });
    assert.equal(sourcesLine([source('freehire', 'failing'), source('jooble', 'failing')], [JOOBLE_DOWN])?.text, 'freehire non funziona.');
  });
});

describe('each problem once in Stato (#311)', () => {
  const idle = { phase: 'idle', startedAt: null, done: 0, total: 0, ready: 0, etaMs: null } as const;
  const waiting = { phase: 'llm-down', startedAt: 1, done: 4, total: 16, ready: 12, etaMs: null } as const;
  const activity = (more: object = {}) =>
    ({ at: 1, queue: idle, waiting: [], searching: [], nextSearchAt: '2026-12-07T12:00:00Z', companies: null, transit: null, ...more });
  const recap = { found: 23, filtered: 9, evaluated: 14, good: 3, sent: 1 };
  const llm = { healthy: true, state: 'idle', model: 'Qwen3.5 9B', msPerPosting: 42_000, setup: null, noAi: [] };
  const update = { enabled: true, latest: null, newer: false, devBuild: false, checkedAt: null, error: null, how: 'guide', howUrl: 'https://example.org/', install: null };
  /** An install where all is well: freehire and Jooble on, the others off or without their key */
  const status = (more: object = {}) => ({
    version: '0.62.0', llm, pending: 0, usage: { brave: null, adzuna: null }, recent: { today: recap, week: recap },
    telegram: { configured: true, token: true }, transit: { available: false }, problems: [], backup: { lastAt: null, count: 0 }, lanUrls: [],
    sources: [source('freehire', 'ok'), source('jooble', 'ok'), source('adzuna', 'nokey'), source('cliclavoro'), source('linkedin')],
    weakPassword: false, activity: activity(), cloudAi: [], update, desktop: null, ...more,
  }) as unknown as Status;
  const withSource = (id: SourceId, state: SourceHealth['state'], more: object = {}) =>
    status({ sources: status().sources.map((s) => (s.id === id ? source(id, state) : s)), ...more });
  const down = { llm: { ...llm, healthy: false }, activity: activity({ queue: waiting }) };

  /** Each state, the words that say what is wrong and how often the whole page has them; then whether all is well */
  const states: [string, Status, [RegExp, number][], boolean][] = [
    ['all well', status(), [[/non funziona|non risponde|manca|nessuna fonte/gi, 0]], true],
    ['no source on', status({ sources: status().sources.map((s) => source(s.id)), activity: activity({ nextSearchAt: null }) }),
      [[/nessuna fonte/gi, 1], [/si accend\w+ in Impostazioni/gi, 0]], false],
    ['a source failing since a moment ago', withSource('jooble', 'failing'), [[/Jooble/g, 1], [/non funziona/g, 1]], false],
    ['a source failing for a day', withSource('jooble', 'failing', { problems: [JOOBLE_DOWN] }), [[/Jooble/g, 1], [/Jooble non funziona/g, 0]], false],
    ['a source paused', withSource('linkedin', 'paused'), [[/LinkedIn|in pausa/g, 0]], true],
    ['a source searching', withSource('freehire', 'searching', { activity: activity({ searching: ['freehire'] }) }), [[/freehire/g, 1]], true],
    ['a key missing', withSource('jooble', 'nokey'), [[/\bchiave\b/gi, 0]], true],
    ['the AI down for a moment', status(down), [[/non risponde/gi, 1]], false],
    ['the AI down for long', status({ ...down, problems: [AI_DOWN] }), [[/non risponde/gi, 1], [/12 annunci/g, 1]], false],
    ['Ollama to install', status({ llm: { ...llm, healthy: false, model: null, setup: 'no-ollama' }, activity: activity({ queue: { ...idle, ready: 9 } }) }),
      [[/Ollama/g, 1], [/da installare|non è ancora installata/gi, 0]], false],
    ['Telegram turning the bot down', status({ problems: [{ text: 'Telegram rifiuta il bot.', action: { label: 'Apri Telegram', section: 'telegram' } }] }),
      [[/rifiuta il bot/g, 1], [/Collegato/g, 0]], false],
    ['a version out for a month', status({
      update: { ...update, newer: true, latest: { version: '0.70.0', url: 'https://example.org/', publishedAt: '2026-11-01T10:00:00Z' } },
      problems: [{ text: 'Job Radar non è aggiornato da più di un mese: c\'è la versione 0.70.0.' }],
    }), [[/non è aggiornato/g, 1], [/È uscita la versione/g, 0]], false],
  ];

  for (const [name, s, said, well] of states) {
    it(name, async () => {
      const { createElement } = await import('react');
      const { renderToStaticMarkup } = await import('react-dom/server');
      const { StatusView } = await import('../src/status/StatusView.tsx');
      const $ = load(renderToStaticMarkup(createElement(StatusView, {
        status: s, activity: s.activity, live: true, profile: profile() as unknown as Profile, profilesCount: 1, go: () => undefined,
      })));
      for (const [words, times] of said) assert.equal(($('.status').text().match(words) ?? []).length, times, String(words));
      assert.equal($('.all-good').length, well ? 1 : 0, '«Tutto funziona»');
      assert.ok($('button').is((_, b) => /^(Vedi le fonti|Apri le fonti|Accendi una fonte)$/.test($(b).text())), 'the way to the sources');
      assert.equal($('#ai').length, 1, '«controlla in Stato» lands on it');
    });
  }
});
