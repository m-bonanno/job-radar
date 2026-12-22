import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { Person } from '../src/api.ts';
import {
  botNote, chatLabel, keySearchNote, phoneAccessLine, promoteText, REMOVE, removeAsk, removePersonText, TAILSCALE_STEPS, tokenSaved,
  whereText,
} from '../src/lib/settingsPage.ts';

// Impostazioni (#248): a key's line in plain words, «Togli» asked first with what it costs, how a key last worked (the
// bot's name, a source's last search), every source switched on and off alike, whether the phone can come in, and what
// removing or promoting a person means. The lib in Node, the fields rendered to HTML (tsx-loader.ts). Invented names.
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

  it('tells a source\'s last search after its key, once there is one, and nothing while it is off', () => {
    const at = '2026-12-07T09:55:00Z';
    assert.deepEqual(keySearchNote('Jooble', { at, ok: true, keyRefused: false }, true, NOW),
      { tone: 'ok', text: 'Jooble risponde (ultima ricerca 5 min fa).' });
    assert.deepEqual(keySearchNote('Jooble', { at, ok: false, keyRefused: true }, true, NOW),
      { tone: 'bad', text: 'Jooble rifiuta la chiave: controlla di averla copiata intera.' });
    assert.match(keySearchNote('Adzuna', { at, ok: false, keyRefused: false }, true, NOW)!.text, /i dettagli sono in Stato/);
    assert.equal(keySearchNote('Jooble', null, true, NOW), null, 'no search yet: the saved message said it will be tried');
    assert.equal(keySearchNote('Jooble', { at, ok: true, keyRefused: false }, false, NOW), null);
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
    assert.equal(mine('button').length, 0);
    assert.match(mine('select').attr('title') ?? '', /un'altra persona che gestisce Job Radar/);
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

describe('a source of postings', () => {
  it('is switched on and off alike, with or without a key; the switch waits for a missing key', async () => {
    const $ = await render((h, m) => h(m.SourceSetting, {
      name: 'Jooble', switchLabel: 'Cerca su Jooble', hint: 'Serve una chiave.', on: true, needsKey: true,
      onSwitch: async () => undefined,
    }));
    const box = $('label:contains("Cerca su Jooble") [role=switch]');
    assert.deepEqual([box.attr('aria-checked'), box.attr('aria-disabled')], ['false', 'true']);
    assert.match($.text(), /Si accende quando c'è la chiave/);
    const on = await render((h, m) => h(m.SourceSetting, {
      name: 'Jooble', switchLabel: 'Cerca su Jooble', hint: '', on: false, onSwitch: async () => undefined,
    }));
    const free = on('[role=switch]');
    assert.deepEqual([free.attr('aria-checked'), free.attr('aria-disabled')], ['false', undefined], 'off with its key: it can come on again');
  });

  it('shows a risk to accept as a caution, not an ordinary hint (LinkedIn)', async () => {
    const $ = await render((h, m) => h(m.SourceSetting, {
      name: 'LinkedIn', switchLabel: 'Cerca anche su LinkedIn (a tuo rischio)', hint: 'I termini non lo permettono.', caution: true,
      on: false, onSwitch: async () => undefined,
    }));
    assert.equal($('p.caution').text(), 'I termini non lo permettono.');
    assert.equal($('[role=switch]').attr('aria-describedby'), $('p.caution').attr('id'));
    assert.match($('label:has([role=switch])').text(), /a tuo rischio/);
  });
});
