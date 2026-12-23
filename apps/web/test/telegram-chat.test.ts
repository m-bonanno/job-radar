import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { isPrivateChat } from '../../../shared/rules.ts';
import type { Profile } from '../../../shared/types.ts';

// Profilo → Avvisi: alerts in a private chat with the bot (linked by a one-time link), or a channel
register('./tsx-loader.ts', import.meta.url);

describe('a private chat with the bot', () => {
  it('is told from a channel by its id: a person\'s is a positive number', () => {
    assert.equal(isPrivateChat('555001'), true);
    assert.equal(isPrivateChat('-1001234567890'), false);
    assert.equal(isPrivateChat('@nomecanale'), false);
    assert.equal(isPrivateChat(undefined), false);
  });
});

describe('the Telegram settings of a profile', () => {
  type Opts = { hasToken?: boolean; manage?: boolean; noAi?: boolean; home?: boolean; dirty?: boolean; configured?: boolean };
  const render = async (notify: Partial<Profile['notify']>, opts: Opts = {}) => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { TelegramSettings } = await import('../src/profile/TelegramSettings.tsx') as typeof import('../src/profile/TelegramSettings.tsx');
    return load(renderToStaticMarkup(createElement(TelegramSettings, {
      profileId: 'p', notify: { telegram: false, minScore: 75, ...notify }, onChange: () => undefined, onUnlink: async () => undefined,
      configured: opts.configured ?? false, hasToken: opts.hasToken ?? true, dirty: opts.dirty ?? false, manage: opts.manage ?? true,
      go: () => undefined, noAi: opts.noAi, home: opts.home,
    })));
  };

  it('without a bot: a link to Impostazioni for whoever manages Job Radar, who sets it up for a member (#164)', async () => {
    let $ = await render({}, { hasToken: false });
    assert.equal($('a[href="#impostazioni/telegram"]').text(), 'Impostazioni → Telegram');
    $ = await render({}, { hasToken: false, manage: false });
    assert.equal($('a').length, 0);
    assert.match($('p.muted').first().text(), /lo imposta chi lo gestisce/);
  });

  it('offers «Collega Telegram» first, and a channel as the other way, folded unless one is in use (#248)', async () => {
    let $ = await render({});
    const buttons = $('button').toArray().map((b) => $(b).text());
    assert.ok(buttons.includes('Collega Telegram'));
    const channel = () => $('button[aria-expanded]').filter((_, b) => $(b).text() === 'Usa un canale invece della chat privata');
    assert.equal(channel().attr('aria-expanded'), 'false');
    assert.equal($('select').first().closest('[hidden]').length, 1);
    $ = await render({ chatId: '-1001234567890' });
    assert.equal(channel().attr('aria-expanded'), 'true', 'its own channel');
    $ = await render({}, { configured: true });
    assert.equal(channel().attr('aria-expanded'), 'true', 'the channel of Impostazioni');
  });

  it('asks which postings to send in the cards\' words, a score only when picked by hand (#248)', async () => {
    let $ = await render({ chatId: '555001', telegram: true });
    const which = $('select').first();
    assert.equal(which.prev('label').text(), 'Quali annunci inviare');
    assert.equal(which.find('option[selected]').text(), 'Solo «Molto adatto» (punteggio da 75)');
    assert.equal($('input[type=range]').length, 0);
    $ = await render({ chatId: '555001', telegram: true, minScore: 50 });
    assert.equal($('select').first().find('option[selected]').text(), 'Anche «Adatto» (punteggio da 50)');
    $ = await render({ chatId: '555001', telegram: true, minScore: 70 });
    assert.equal($('select').first().find('option[selected]').text(), 'Scegli il punteggio…');
    assert.equal($('input[type=range]').length, 1);
    assert.equal($('.score-pick b').text(), 'da 70 · Adatto');
  });

  it('says what «Messaggi essenziali» leaves out, and folds the tests under «Prova e rinvia» (#248)', async () => {
    let $ = await render({ chatId: '555001', telegram: true });
    assert.ok($('label:has([role=checkbox])').toArray().some((l) => $(l).text() === "Messaggi essenziali (senza i motivi dell'AI)"));
    assert.equal($('button[aria-expanded=false]').text(), 'Prova e rinvia');
    assert.doesNotMatch($.text(), /Strumenti/);
    // «Rinvia» can't go with edits not saved: the reason is in view, not in a tooltip
    $ = await render({ chatId: '555001', telegram: true }, { dirty: true });
    const resend = $('button').filter((_, b) => $(b).text() === 'Rinvia');
    assert.ok(resend.is('[disabled], [aria-disabled=true]'));
    assert.equal($(`#${resend.attr('aria-describedby')}`).text(), 'Prima salva le modifiche del profilo.');
    assert.equal(resend.attr('title'), undefined);
  });

  it('without any AI, says that only the daily summary brings postings, and asks for its hour (#225)', async () => {
    const on = { chatId: '555001', telegram: true };
    let $ = await render(on, { noAi: true });
    assert.match($('label:has([role=checkbox])').first().text(), /^Invia i nuovi annunci su Telegram$/);
    assert.equal($('input[type=range]').length, 0, 'no score threshold: nothing has a score');
    assert.equal($('select').first().closest('label').find('small.hint').text(),
      "Senza AI arriva solo il riepilogo del giorno: scegli l'ora qui sopra.");
    assert.doesNotMatch($.text(), /Tocca le stelle|il radar funziona|Rinvia i migliori/);

    $ = await render({ ...on, digestHour: 9 }, { noAi: true, home: true });
    assert.match($.text(), /al massimo 8, i più vicini a casa prima/);
    assert.match($.text(), /quanto dista ogni annuncio da casa/);
    $ = await render({ ...on, digestHour: 9, brief: true }, { noAi: true });
    assert.match($.text(), /al massimo 8, i più recenti prima/);
    assert.match($.text(), /Messaggi essenziali \(senza la distanza da casa\)/);

    // With an AI, the threshold and the message per posting as before
    $ = await render(on);
    assert.equal($('select').first().prev('label').text(), 'Quali annunci inviare');
    assert.match($.text(), /il radar funziona/);
    assert.doesNotMatch($.text(), /Senza AI/);
  });

  it('once linked, says where the alerts go and offers «Scollega», acting at once, without the channel picker', async () => {
    const $ = await render({ chatId: '555001', telegram: true });
    assert.match($('.field').first().text(), /chat privata con il bot/);
    assert.ok($('button').toArray().some((b) => $(b).text() === 'Scollega'));
    assert.match($('.field').first().find('small.hint').text(), /^Vale subito, senza «Salva»\./);
    assert.equal($('button[aria-expanded]').toArray().some((b) => $(b).text().includes('canale')), false);
  });
});

describe('«Manda su Telegram» on a card (#162)', async () => {
  const { canSendTo } = await import('../src/lib/telegramReach.ts');
  it('only for a profile that can get messages: a bot, and its own chat or the channel of Impostazioni', () => {
    assert.equal(canSendTo({ token: true, configured: true }, {}), true);
    assert.equal(canSendTo({ token: true, configured: false }, { chatId: '123456789' }), true);
    assert.equal(canSendTo({ token: true, configured: false }, {}), false);
    assert.equal(canSendTo({ token: false, configured: false }, { chatId: '123456789' }), false);
  });
});
