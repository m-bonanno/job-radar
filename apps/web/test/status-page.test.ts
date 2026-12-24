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
import { folded } from './render.ts';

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
    assert.deepEqual(steps('off', 'off', true), [], 'off on purpose: nothing to install');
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
  const line = (msPerPosting: number | null, measuring = false) => speedLine({ msPerPosting, measuring });
  it('is a plain line until it takes over three minutes a posting, then amber with the way to what can be done (#370)', () => {
    assert.deepEqual(line(null), { tone: '', text: 'La velocità si vede dopo i primi annunci.' });
    assert.deepEqual(line(null, true), { tone: '', text: 'Sto misurando la velocità con un annuncio inventato.' });
    assert.deepEqual(line(42_000), { tone: '', text: 'Circa 42 secondi per annuncio.' });
    assert.deepEqual(line(180_000), { tone: '', text: 'Circa 3 minuti per annuncio.' });
    assert.deepEqual(line(250_000), {
      tone: 'mid', text: 'Lenta: circa 4 minuti per annuncio.',
      action: { label: 'Che cosa puoi fare', tab: 'settings', section: 'modello' },
    });
  });
});

describe('«Cosa non funziona» (#160)', () => {
  it('says each problem in plain words, with the button to where it is fixed and the error folded', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('./markup.ts');
    const { Problems } = await import('../src/status/StatusView.tsx');
    const $ = load(renderToStaticMarkup(createElement(Problems, {
      go: () => undefined,
      problems: [
        { text: 'freehire: nessuna ricerca riuscita da 25 ore.', detail: 'segretario: HTTP 500', action: { label: 'Apri le fonti', section: 'fonti' } },
        { text: 'Spazio su disco quasi finito: 1,4 GB liberi.' },
      ],
    })));
    const [first, second] = $('li').toArray().map((li) => $(li));
    assert.deepEqual(first!.find('button').map((_, b) => $(b).text()).get().sort(), ['Apri le fonti', 'Dettagli tecnici']);
    assert.equal(folded($, 'Dettagli tecnici').panel.text(), 'segretario: HTTP 500');
    assert.equal(second!.find('button').length, 0);
  });
});

const source = (id: SourceId, state: SourceHealth['state'] = 'off'): SourceStatus => ({
  id, label: SOURCE_LABEL[id]!, enabled: !['off', 'unused', 'nokey'].includes(state), running: state === 'searching', pollMinutes: 60,
  lastRunAt: '2026-12-07T09:20:00Z', lastOkAt: null, lastError: null, fitsWeek: 3, pausedUntil: null, nextRunAt: null,
  health: { state, label: state === 'unused' ? 'Accesa, ma nessun profilo abita in Veneto o vicino' : state, note: null },
});
const JOOBLE_DOWN: StatusProblem = { text: 'Jooble: nessuna ricerca riuscita da 26 ore.', action: { label: 'Apri le fonti', section: 'fonti' } };

describe('the sources in Stato (#311)', () => {
  it('are one line: the ones that don\'t work, else how many are on; none on is a step of its own', () => {
    assert.deepEqual(sourcesLine([source('freehire', 'ok'), source('jooble', 'searching'), source('adzuna', 'nokey')], []), { tone: 'good', text: '2 accese su 3.' });
    assert.deepEqual(sourcesLine([source('freehire', 'ok'), source('jooble', 'failing')], []), { tone: 'bad', text: 'Jooble non funziona.' });
    assert.equal(sourcesLine((['freehire', 'jooble', 'adzuna'] as const).map((id) => source(id, 'failing')), [])?.text, 'freehire, Jooble e Adzuna non funzionano.');
    assert.equal(sourcesLine([source('freehire'), source('jooble', 'nokey')], []), null);
    // Switched on with nobody to search for, it counts as its switch says; alone, it is that step too
    assert.equal(sourcesLine([source('freehire', 'ok'), source('cliclavoro', 'unused')], [])?.text, '2 accese su 2.');
    assert.equal(sourcesLine([source('freehire'), source('cliclavoro', 'unused')], []), null);
  });

  it('say in amber what slows one down: a pause, a search that worked in part', () => {
    const line = (...states: SourceHealth['state'][]) => {
      const l = sourcesLine((['freehire', 'jooble', 'adzuna', 'linkedin'] as const).map((id, i) => source(id, states[i])), []);
      return `${l?.tone}: ${l?.text}`;
    };
    assert.equal(line('paused'), 'mid: 1 accesa su 4, in pausa.');
    assert.equal(line('partial'), 'mid: 1 accesa su 4, funziona in parte.');
    assert.equal(line('ok', 'paused', 'partial', 'partial'), 'mid: 4 accese su 4, 1 in pausa, 2 funzionano in parte.');
  });

  it('don\'t say again one that is a problem already, nor in green that all is well', () => {
    assert.deepEqual(sourcesLine([source('freehire', 'ok'), source('jooble', 'failing')], [JOOBLE_DOWN]), { tone: '', text: '2 accese su 2.' });
    assert.equal(sourcesLine([source('freehire', 'failing'), source('jooble', 'failing')], [JOOBLE_DOWN])?.text, 'freehire non funziona.');
    assert.deepEqual(sourcesLine([source('freehire', 'ok'), source('jooble', 'paused')], [JOOBLE_DOWN]), { tone: '', text: '2 accese su 2.' });
    // With another one the count has them all, as the index beside it
    assert.equal(sourcesLine([source('linkedin', 'paused'), source('jooble', 'paused')], [JOOBLE_DOWN])?.text, '2 accese su 2, 2 in pausa.');
  });
});

describe('each problem once in Stato (#311)', () => {
  const idle = { phase: 'idle', startedAt: null, done: 0, total: 0, ready: 0, etaMs: null } as const;
  const waiting = { phase: 'llm-down', startedAt: 1, done: 4, total: 16, ready: 12, etaMs: null } as const;
  const activity = (more: object = {}) =>
    ({ at: 1, queue: idle, waiting: [], searching: [], nextSearchAt: '2026-12-07T12:00:00Z', companies: null, transit: null, ...more });
  const recap = { found: 23, filtered: 9, evaluated: 14, good: 3, sent: 1 };
  const llm = { healthy: true, state: 'idle', model: 'Qwen3.5 9B', msPerPosting: 42_000, measuring: false, setup: null, noAi: [] };
  const update = { enabled: true, latest: null, newer: false, devBuild: false, checkedAt: null, error: null, how: 'guide', howUrl: 'https://example.org/', install: null };
  const newer = { ...update, newer: true, latest: { version: '0.70.0', url: 'https://example.org/', publishedAt: '2026-11-01T10:00:00Z' } };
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

  const only = (id: SourceId, state: SourceHealth['state'], more: object = {}) =>
    status({ sources: status().sources.map((s) => source(s.id, s.id === id ? state : 'off')), ...more });
  const cloud = (more: object) => ({ cloudAi: [{
    profileId: 'p', name: 'Alex Prova', model: 'deepseek-chat', household: false, month: { calls: 90, cost: 5.02 }, total: { calls: 90, cost: 5.02 },
    limit: { monthly: null, reached: false, from: 'own' }, balance: null, problem: null, ...more,
  }] });

  /**
   * Each state, the words that say what is wrong and how often the whole page has them; whether all is well; the
   * profile on screen, when it isn't the usual one
   */
  const states: [string, Status, [RegExp, number][], boolean, object?][] = [
    ['all well', status(), [[/non funziona|non risponde|manca|nessuna fonte/gi, 0]], true],
    ['no source on', status({ sources: status().sources.map((s) => source(s.id)), activity: activity({ nextSearchAt: null }) }),
      [[/nessuna fonte/gi, 1], [/si accend\w+ in Impostazioni/gi, 0]], false],
    ['a source failing since a moment ago', withSource('jooble', 'failing'), [[/Jooble/g, 1], [/non funziona/g, 1]], false],
    ['a source failing for a day', withSource('jooble', 'failing', { problems: [JOOBLE_DOWN] }), [[/Jooble/g, 1], [/Jooble non funziona/g, 0], [/Collegato/g, 1]], false],
    ['a source paused', withSource('linkedin', 'paused'), [[/3 accese su 5, 1 in pausa\./g, 1], [/LinkedIn/g, 0]], true],
    ['the only source on paused', only('jooble', 'paused'), [[/1 accesa su 5, in pausa\./g, 1], [/Jooble/g, 0]], false],
    ['a source paused for a day', withSource('jooble', 'paused', { problems: [JOOBLE_DOWN] }), [[/Jooble/g, 1], [/in pausa/g, 0]], false],
    ['a source working in part', withSource('jooble', 'partial'), [[/2 accese su 5, 1 funziona in parte\./g, 1], [/Jooble/g, 0]], true],
    ['only ClicLavoro on, with no profile near', only('cliclavoro', 'unused', { activity: activity({ nextSearchAt: null }) }),
      [[/ClicLavoro Veneto è accesa, ma nessun profilo abita in Veneto o vicino, quindi Job Radar non cerca niente\./g, 1],
        [/nessuna fonte/gi, 0], [/ClicLavoro/g, 1], [/Accendi un'altra fonte/g, 1]], false],
    ['a source searching', withSource('freehire', 'searching', { activity: activity({ searching: ['freehire'] }) }), [[/freehire/g, 1]], true],
    ['a key missing', withSource('jooble', 'nokey'), [[/\bchiave\b/gi, 0]], true],
    ['the AI down for a moment', status(down), [[/non risponde/gi, 1]], false],
    ['the AI down for long', status({ ...down, problems: [AI_DOWN] }), [[/non risponde/gi, 1], [/12 annunci/g, 1]], false],
    ['Ollama to install', status({ llm: { ...llm, healthy: false, model: null, setup: 'no-ollama' }, activity: activity({ queue: { ...idle, ready: 9 } }) }),
      [[/Ollama/g, 1], [/da installare|non è ancora installata/gi, 0]], false],
    ['Telegram turning the bot down', status({ problems: [{ text: 'Telegram rifiuta il bot.', action: { label: 'Apri Telegram', section: 'telegram' } }] }),
      [[/rifiuta il bot/g, 1], [/Collegato/g, 0]], false],
    ['the technical warnings\' chat broken, and a profile with nowhere for its alerts', status({
      telegram: { configured: false, token: true },
      problems: [{ text: 'La chat degli avvisi tecnici non riceve più.', action: { label: 'Apri Telegram', section: 'telegram' } }],
    }), [[/non riceve più/g, 1], [/gli avvisi di Alex Prova non hanno ancora dove arrivare/g, 1]], false],
    ['the alerts switched off', status(), [[/avvisi attivi/g, 0], [/Avvisi spenti/g, 1]], true, { telegram: false }],
    ['the AI on the internet at its limit', status({
      ...cloud({ limit: { monthly: 5, reached: true, from: 'own' } }),
      problems: [{ text: 'Alex Prova ha raggiunto il limite di spesa del mese per l\'AI su internet (5,00 $): i suoi annunci aspettano.' }],
    }), [[/raggiunto il (limite|massimo)/gi, 1]], false],
    ['the credit of the AI on the internet low', status({
      ...cloud({ balance: { available: true, low: true, amounts: [{ currency: 'USD', total: 0.4 }] } }),
      problems: [{ text: 'Il credito DeepSeek della chiave di Alex Prova (…a1b2) è quasi finito: restano 0,40 $.' }],
    }), [[/credito DeepSeek/gi, 1]], false],
    ['a version out', status({ update: newer }), [[/È uscita la versione 0\.70\.0/g, 1], [/Come aggiornare/g, 1]], true],
    ['a version out for a month', status({ update: newer, problems: [{
      text: 'Job Radar non è aggiornato da più di un mese: c\'è la versione 0.70.0, quella installata è la 0.62.0.',
      action: { label: 'Come aggiornare', section: 'aggiornamenti' },
    }] }), [[/non è aggiornato/g, 1], [/È uscita la versione/g, 0], [/Come aggiornare/g, 1]], false],
  ];

  for (const [name, s, said, well, notify] of states) {
    it(name, async () => {
      const { createElement } = await import('react');
      const { renderToStaticMarkup } = await import('./markup.ts');
      const { StatusView } = await import('../src/status/StatusView.tsx');
      const $ = load(renderToStaticMarkup(createElement(StatusView, {
        status: s, error: undefined, onRetry: () => undefined, activity: s.activity, live: true, profilesCount: 1, go: () => undefined,
        profile: { ...profile(), notify: { ...profile().notify, ...notify } } as unknown as Profile,
      })));
      for (const [words, times] of said) assert.equal(($.text().match(words) ?? []).length, times, String(words));
      assert.equal($('h3:contains("Tutto funziona")').length, well ? 1 : 0, '«Tutto funziona»');
      assert.ok($('button').is((_, b) => /^(Vedi le fonti|Apri le fonti|Accendi una fonte|Accendi un'altra fonte)$/.test($(b).text())), 'the way to the sources');
      assert.equal($('#ai').length, 1, '«controlla in Stato» lands on it');
    });
  }
});

describe('Stato while the server doesn\'t say how things are going (#311)', () => {
  it('says why, with the way to ask again; until then that it is loading', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('./markup.ts');
    const { StatusView } = await import('../src/status/StatusView.tsx');
    const page = (error?: string) => load(renderToStaticMarkup(createElement(StatusView, {
      error, onRetry: () => undefined, live: true, profilesCount: 1, go: () => undefined,
    })));
    assert.equal(page()('body').text(), 'Caricamento…');
    const failed = page('Job Radar non risponde.');
    assert.equal(failed('[role=alert]').text().replace('Riprova', ''), 'Job Radar non risponde.');
    assert.equal(failed('[role=alert] button').text(), 'Riprova');
  });
});
