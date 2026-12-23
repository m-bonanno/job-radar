import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { AppSettings, Person, SourceHealth, SourceId, SourceStatus } from '../src/api.ts';
import { SOURCE_LABEL } from '../src/lib/constants.ts';
import { clock } from '../src/lib/format.ts';
import {
  botNote, chatLabel, every, phoneAccessLine, promoteText, REMOVE, removeAsk, removePersonText, sourceFacts, sourceNote, TAILSCALE_STEPS,
  tokenSaved, whereText,
} from '../src/lib/settingsPage.ts';
import { menu } from './render.ts';

// Impostazioni (#248): a key's line in plain words, «Togli» asked first with what it costs, the bot's name, each source
// in one row with how it is going (#311), whether the phone can come in, and what removing or promoting a person means.
// The lib in Node, the fields rendered to HTML (tsx-loader.ts). Invented names.
register('./tsx-loader.ts', import.meta.url);

const NOW = Date.parse('2026-12-07T10:00:00Z');

describe('where a key is set', () => {
  it('says it in plain words first, the file\'s name as an aside, agreeing with the key', () => {
    assert.equal(whereText(['app']), 'salvata in Job Radar');
    assert.equal(whereText(['env'], 'o'), 'preso dal file delle impostazioni (.env)');
    assert.equal(whereText(['app', 'env'], 'e'), 'salvate in Job Radar e nel file delle impostazioni (.env)');
  });

  it('says when one saved here stands in for the file\'s', () => {
    assert.equal(whereText(['both'], 'o'), 'salvato in Job Radar, al posto di quello del file delle impostazioni (.env)');
    assert.equal(whereText(['both', 'app'], 'e'), 'salvate in Job Radar', 'half a pair would not come back: no promise');
  });
});

describe('removing a key', () => {
  it('says what it costs before it goes: the token stops everyone\'s alerts', () => {
    assert.equal(REMOVE.token.question, 'Togliere il token? Telegram smette di mandare gli avvisi a tutti finché non lo rimetti.');
    assert.equal(REMOVE.jooble.question, 'Togliere la chiave Jooble? Job Radar smette di cercare su Jooble.');
    for (const ask of Object.values(REMOVE)) {
      assert.match(ask.question, /^Togliere /);
      assert.match(ask.confirm, /^Sì, togli /);
      if (ask.envToo) assert.match(ask.envToo.question, /^Togliere .*\(\.env\)/);
    }
  });

  it('says the .env file\'s comes back when it has one too, instead of a cost that won\'t happen', () => {
    const token = removeAsk(REMOVE.token, ['both']);
    assert.match(token.question, /^Togliere il token salvato in Job Radar\? Torna quello del file delle impostazioni \(\.env\)/);
    assert.doesNotMatch(token.question, /smette/);
    assert.equal(token.confirm, REMOVE.token.confirm);
    assert.match(token.done, /ora si usa quello del file/);
    assert.equal(removeAsk(REMOVE.token, ['app']), REMOVE.token);
    assert.equal(removeAsk(REMOVE.adzuna, ['both', 'app']), REMOVE.adzuna, 'the App Key saved only here would be lost');
    assert.match(removeAsk(REMOVE.adzuna, ['both', 'env']).question, /Tornano quelle del file/);
  });
});

describe('how a key last worked', () => {
  it('names the bot once Telegram told it, or says it turned the token down', () => {
    assert.deepEqual(botNote({ bot: 'radar_prova_bot', botRefused: false }), { tone: 'ok', text: 'Collegato al bot @radar_prova_bot' });
    assert.equal(botNote({ bot: null, botRefused: true })?.tone, 'bad');
    assert.equal(botNote({ bot: null, botRefused: false }), null);
    assert.equal(tokenSaved('radar_prova_bot'), 'Collegato al bot @radar_prova_bot.');
    assert.match(tokenSaved(null), /^Token salvato\. Telegram ora non risponde/);
  });
});

const source = (id: SourceId, state: SourceHealth['state'], more: Partial<SourceStatus> = {}, note: string | null = null): SourceStatus => ({
  id, label: SOURCE_LABEL[id]!, enabled: !['off', 'unused', 'nokey'].includes(state), running: state === 'searching', pollMinutes: 60, fitsWeek: 3,
  lastRunAt: '2026-12-07T09:55:00Z', lastOkAt: null, lastError: null, pausedUntil: null, nextRunAt: '2026-12-07T11:20:00Z',
  health: { state, label: state, note }, ...more,
});

describe('how a source is going (#311)', () => {
  const next = clock('2026-12-07T11:20:00Z');

  it('says whether it is worth keeping on, when it searches and how often; switched off, only what it had brought', () => {
    assert.equal(sourceFacts(source('jooble', 'ok'), '', NOW), `3 annunci adatti negli ultimi 7 giorni · ultima ricerca 5 min fa, prossima alle ${next} (ogni ora)`);
    assert.match(sourceFacts(source('jooble', 'ok', { fitsWeek: 0 }), '', NOW), /^Nessun annuncio adatto negli ultimi 7 giorni · /);
    assert.match(sourceFacts(source('jooble', 'ok', { nextRunAt: '2026-12-08T11:20:00Z' }), '', NOW), new RegExp(`prossima domani alle ${next} `));
    assert.equal(sourceFacts(source('jooble', 'ok', { lastRunAt: null }), '', NOW), `Non ha ancora cercato: parte alle ${next}`);
    assert.equal(sourceFacts(source('jooble', 'searching', { lastRunAt: null, nextRunAt: null }), '', NOW), 'È la sua prima ricerca');
    for (const state of ['off', 'unused'] as const) assert.equal(sourceFacts(source('jooble', state), '', NOW), '3 annunci adatti negli ultimi 7 giorni');
    assert.equal(sourceFacts(source('jooble', 'nokey', { fitsWeek: 0 }), '', NOW), '');
  });

  it('doesn\'t say twice when it searches next, and always says when it last tried', () => {
    assert.match(sourceFacts(source('jooble', 'failing'), `L'ultima ricerca non è riuscita: riprovo da solo alle ${next}.`, NOW), /· ultima ricerca 5 min fa \(ogni ora\)$/);
    assert.match(sourceFacts(source('adzuna', 'paused'), 'Finite le ricerche gratuite di oggi: riprendo domani.', NOW), /· ultima ricerca 5 min fa \(ogni ora\)$/);
  });

  it('says how often in whole hours, never more often than it is', () => {
    assert.deepEqual([30, 60, 198, 1440].map(every), ['ogni 30 min', 'ogni ora', 'ogni 4 ore', 'una volta al giorno']);
  });

  it('says what to do about a key right where it is changed, the error as it came folded', () => {
    const at = '2026-12-07T09:55:00Z';
    const failing = source('jooble', 'failing', { lastError: 'segreteria: HTTP 403' }, 'Riprovo da solo.');
    assert.deepEqual(sourceNote(failing, { at, ok: false, keyRefused: true }),
      { tone: 'bad', text: 'Jooble rifiuta la chiave: controlla di averla copiata intera.', detail: 'segreteria: HTTP 403' });
    assert.deepEqual(sourceNote(failing, { at, ok: false, keyRefused: false }), { tone: 'bad', text: 'Riprovo da solo.', detail: 'segreteria: HTTP 403' });
    // The key was changed after that search: not to be changed again
    assert.deepEqual(sourceNote(failing, null),
      { tone: 'mid', text: 'È successo prima del cambio di chiave: alla prossima ricerca provo quella nuova.' });
  });

  it('is amber for a pause, with no error to show, and silent when all is well', () => {
    assert.deepEqual(sourceNote(source('linkedin', 'paused', { lastError: 'HTTP 429' }, 'In pausa fino alle 13:00.')), { tone: 'mid', text: 'In pausa fino alle 13:00.' });
    assert.equal(sourceNote(source('freehire', 'ok')), null);
  });
});

describe('the chats the bot found', () => {
  it('are named as people know them, never by their number', () => {
    assert.equal(chatLabel({ title: 'Mario', type: 'private' }), 'Mario (chat privata)');
    assert.equal(chatLabel({ title: 'Offerte di prova', type: 'channel' }), 'Offerte di prova (canale)');
    assert.equal(chatLabel({ title: 'Casa', type: 'supergroup' }), 'Casa (gruppo)');
  });
});

describe('«Dal telefono»', () => {
  it('says whether the phone can come in now', () => {
    assert.deepEqual(phoneAccessLine(true), { tone: 'good', text: 'Accesso dal telefono: aperto, sullo stesso Wi-Fi.' });
    assert.deepEqual(phoneAccessLine(false), { tone: '', text: 'Accesso dal telefono sullo stesso Wi-Fi: chiuso.' });
  });

  it('sums up the Tailscale steps in Italian', () => {
    assert.equal(TAILSCALE_STEPS.length, 4);
    assert.match(TAILSCALE_STEPS[0]!, /^Installa Tailscale/);
  });
});

describe('a person in «Persone»', () => {
  it('is removed or made to manage Job Radar only after saying what it means', () => {
    assert.equal(removePersonText('Bea Prova'),
      'Bea Prova non potrà più entrare. I suoi profili restano e li vedi tu; se usavano l\'AI su internet tornano all\'AI di questo computer.');
    assert.match(promoteText('Bea Prova'), /^Bea Prova potrà gestire Job Radar come te/);
  });

  it('has «Togli» on the others\' rows, not on one\'s own', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { PersonRow } = await import('../src/settings/People.tsx');
    const me: Person = { id: 'a', name: 'Alex Prova', role: 'admin', hasPin: true };
    const row = (p: Person) => load(renderToStaticMarkup(createElement(PersonRow, { p, me, reload: async () => undefined })));
    const other = row({ id: 'b', name: 'Bea Prova', role: 'member', hasPin: true });
    assert.equal(other('button:contains("Togli")').length, 2, '«Togli il PIN» and «Togli»');
    assert.equal(other('.confirm').length, 0, 'asked only once pressed');
    const mine = row(me);
    assert.equal(mine('button:not([role=combobox])').length, 0);
    assert.ok(menu(mine, 'Cosa può fare Alex Prova').button.is('[disabled]'));
  });
});

async function render(el: (h: typeof import('react').createElement, m: typeof import('../src/settings/SettingsView.tsx')) => unknown) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const m = await import('../src/settings/SettingsView.tsx');
  return load(renderToStaticMarkup(el(createElement, m) as Parameters<typeof renderToStaticMarkup>[0]));
}

describe('a key set', () => {
  it('takes one line: where it is set, «Cambia» and «Togli», and how it last worked under it', async () => {
    const $ = await render((h, m) => h(m.SecretField, {
      label: 'Token del bot', hint: 'Lo dà @BotFather.', ending: 'o', remove: REMOVE.token,
      note: { tone: 'ok', text: 'Collegato al bot @radar_prova_bot' },
      inputs: [{ label: 'Token del bot', placeholder: '123…', source: 'app' }], onSave: async () => undefined,
    }));
    assert.match($('.key-line').text(), /Token del bot.*salvato in Job Radar/);
    assert.deepEqual($('.key-line button').map((_, b) => $(b).text()).get(), ['Cambia', 'Togli']);
    assert.equal($('.key-line button').last().attr('aria-label'), 'Togli: Token del bot');
    assert.equal($('.status-text.ok').text(), 'Collegato al bot @radar_prova_bot');
    assert.equal($('input').length, 0, 'never its value, nor a field while set');
    assert.equal($('.confirm').length, 0, 'asked only once «Togli» is pressed');
  });

  it('saved here over the .env file\'s can be taken away, asking with the file\'s coming back', async () => {
    const $ = await render((h, m) => h(m.SecretField, {
      label: 'Token del bot', hint: '', ending: 'o', remove: REMOVE.token,
      inputs: [{ label: 'Token del bot', placeholder: '', source: 'both' }], onSave: async () => undefined,
    }));
    assert.match($('.key-line').text(), /salvato in Job Radar, al posto di quello del file/);
    assert.deepEqual($('.key-line button').map((_, b) => $(b).text()).get(), ['Cambia', 'Togli']);
  });

  it('from the .env file can be changed but not taken away here', async () => {
    const $ = await render((h, m) => h(m.SecretField, {
      label: 'Chiave Jooble', hint: '', remove: REMOVE.jooble,
      inputs: [{ label: 'Chiave Jooble', placeholder: '', source: 'env' }], onSave: async () => undefined,
    }));
    assert.match($('.key-line').text(), /presa dal file delle impostazioni \(\.env\)/);
    assert.deepEqual($('.key-line button').map((_, b) => $(b).text()).get(), ['Cambia']);
  });
});

describe('«Fonti degli annunci» (#311)', () => {
  const KEY = { lastSearch: null, enabled: true };
  /** freehire on, both keys set, the rest off; `states`: how the others are going */
  async function page(states: Partial<Record<SourceId, SourceHealth['state']>> = {}, more: object = {}) {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { SourcesSettings } = await import('../src/settings/SourcesSettings.tsx');
    const settings = {
      freehire: { enabled: true, companyPagesOnly: false }, cliclavoro: { enabled: false }, linkedin: { enabled: false, source: 'app' },
      jooble: { ...KEY, source: 'app' }, adzuna: { ...KEY, appId: 'app', appKey: 'app', everyHours: null, minHours: 2 }, ...more,
    } as AppSettings;
    const ids: SourceId[] = ['jooble', 'freehire', 'adzuna', 'cliclavoro', 'linkedin'];
    const sources = ids.map((id) => {
      const state = states[id] ?? (id === 'freehire' ? 'ok' : 'off');
      return source(id, state, {}, ['failing', 'partial', 'paused'].includes(state) ? 'Riprendo da solo.' : null);
    });
    const $ = load(renderToStaticMarkup(createElement(SourcesSettings, { settings, sources, update: async () => settings, onRefresh: () => undefined })));
    /** A source's row: whole, and as it is with its part closed */
    const row = (name: string) => $(`.source-item:has(h3:contains("${name}"))`);
    const closed = (name: string) => {
      const r = row(name).clone();
      r.find('.source-panel').remove();
      return r;
    };
    return { $, row, closed };
  }

  it('gives each source a row with its name, how it is going and one switch, all in view', async () => {
    const { $, closed } = await page({ jooble: 'ok' });
    const names = $('.source-item h3').map((_, h) => $(h).text()).get();
    assert.deepEqual(names, ['freehire', 'ClicLavoro Veneto', 'Jooble', 'Adzuna', 'LinkedIn']);
    for (const name of names) {
      const toggle = closed(name).find('[role=switch]');
      assert.equal(toggle.length, 1, name);
      assert.equal(toggle.attr('aria-label'), `Cerca su ${name}`);
      assert.notEqual(toggle.attr('aria-disabled'), 'true', `${name} can be switched`);
      assert.ok($(`[id="${toggle.attr('aria-describedby')!.split(' ')[0]}"]`).text(), `${name}: the switch says how it is going`);
    }
    assert.equal(closed('Jooble').find('[role=switch]').attr('aria-checked'), 'true');
    assert.equal(closed('ClicLavoro').find('[role=switch]').attr('aria-checked'), 'false');
  });

  it("says that freehire brings LinkedIn's postings too, unless only the companies' pages are asked for (#334)", async () => {
    assert.match((await page()).closed('freehire').text(), /LinkedIn compreso/);
    const only = await page({}, { freehire: { enabled: true, companyPagesOnly: true } });
    assert.doesNotMatch(only.closed('freehire').text(), /LinkedIn/);
  });

  it('says in view what is wrong with a source and what to do, with the dot in its colour', async () => {
    const at = '2026-12-07T09:55:00Z';
    const { closed } = await page({ jooble: 'failing', adzuna: 'failing', linkedin: 'paused' }, {
      jooble: { ...KEY, source: 'app', lastSearch: { at, ok: false, keyRefused: true } },
      adzuna: { ...KEY, appId: 'app', appKey: 'app', everyHours: null, minHours: 2, lastSearch: { at, ok: false, keyRefused: true } },
      linkedin: { enabled: true, source: 'app' },
    });
    assert.match(closed('Jooble').text(), /Jooble rifiuta la chiave: controlla di averla copiata intera\./);
    assert.match(closed('Adzuna').text(), /Adzuna rifiuta la chiave/);
    assert.match(closed('LinkedIn').text(), /Riprendo da solo\./);
    const dots = ['Jooble', 'LinkedIn', 'freehire', 'ClicLavoro'].map((name) => closed(name).find('.dot').attr('class'));
    assert.deepEqual(dots, ['dot bad', 'dot mid', 'dot good', 'dot ']);
  });

  it('never says «Spenta» beside a switch that is on: the settings\' word until the status comes, else why nothing is searched', async () => {
    const on = { enabled: true, source: 'app' };
    const { closed } = await page({ cliclavoro: 'unused', jooble: 'nokey', linkedin: 'off' }, { cliclavoro: on, linkedin: on });
    const label = (name: string) => closed(name).find('.source-name [id$="-state"]').text().trim();
    assert.deepEqual(['LinkedIn', 'Jooble', 'ClicLavoro'].map(label), ['Accesa', 'Accesa', 'unused'], 'just switched on; its key just saved; as the server says it');
    const off = await page({ jooble: 'searching', adzuna: 'ok' }, {
      jooble: { ...KEY, enabled: false, source: 'app' }, adzuna: { ...KEY, appId: null, appKey: null, everyHours: null, minHours: 2 },
    });
    const now = (name: string) => off.closed(name).find('.source-name [id$="-state"]').text().trim();
    assert.deepEqual([now('Jooble'), now('Adzuna')], ['Spenta', 'Manca la chiave'], 'just switched off; its keys just taken away');
  });

  it('has the button to put a missing key in, instead of a switch that can\'t be used', async () => {
    const { closed, row } = await page({ jooble: 'nokey', adzuna: 'nokey' }, {
      jooble: { ...KEY, source: null }, adzuna: { ...KEY, appId: 'app', appKey: null, everyHours: null, minHours: 2 },
    });
    for (const [name, words] of [['Jooble', 'Metti la chiave'], ['Adzuna', 'Metti le chiavi']] as const) {
      assert.equal(closed(name).find('[role=switch]').length, 0, name);
      assert.equal(closed(name).find(`button[aria-label="${words} di ${name}"]`).text(), words);
      assert.ok(row(name).find('.source-panel input').length > 0, `${name}: the field it goes in`);
    }
  });

  it('has «Cambia» and «Togli» for each key in the part that opens', async () => {
    const { $, row } = await page();
    for (const [name, key] of [['Jooble', 'Chiave Jooble'], ['Adzuna', 'Chiavi Adzuna']] as const) {
      const line = row(name).find('.source-panel .key-line');
      assert.ok(line.text().includes(key), key);
      assert.deepEqual(line.find('button').map((_, b) => $(b).text()).get(), ['Cambia', 'Togli']);
    }
  });

  it('keeps in view what must be shown: whose the postings are, and LinkedIn\'s warning before its switch', async () => {
    const { closed } = await page();
    assert.equal(closed('ClicLavoro').find('a').attr('href'), 'https://www.cliclavoroveneto.it');
    assert.match(closed('ClicLavoro').text(), /Regione del Veneto/);
    assert.match(closed('Adzuna').find('a').attr('href')!, /^https:\/\/www\.adzuna\.it/);
    const linkedin = closed('LinkedIn');
    const caution = linkedin.find('.caution');
    assert.match(caution.text(), /I termini di LinkedIn non permettono la lettura automatica/);
    assert.ok(linkedin.find('[role=switch]').attr('aria-describedby')!.split(' ').includes(caution.attr('id')!));
    assert.ok(linkedin.html()!.indexOf('class="caution"') < linkedin.html()!.indexOf('role="switch"'));
  });

  it('searches one source from its row and all of them with one button, unless none can start', async () => {
    const now = (el: ReturnType<Awaited<ReturnType<typeof page>>['row']>) => el.find('button:contains("Cerca ora")');
    const one = await page();
    assert.notEqual(now(one.row('freehire')).attr('aria-disabled'), 'true');
    assert.equal(now(one.row('Jooble')).length, 0, 'switched off');
    assert.equal(one.$('button:contains("Cerca su tutte")').length, 0, 'with one on, its own does the same');
    const more = await page({ jooble: 'paused' });
    assert.equal(now(more.row('Jooble')).attr('aria-disabled'), 'true');
    assert.notEqual(more.$('button:contains("Cerca su tutte")').attr('aria-disabled'), 'true');
    const none = await page({ freehire: 'searching', jooble: 'paused' });
    assert.equal(none.$('button:contains("Cerca su tutte")').attr('aria-disabled'), 'true');
  });
});
