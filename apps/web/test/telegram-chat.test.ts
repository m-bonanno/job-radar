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
  const render = async (notify: Partial<Profile['notify']>, opts: { hasToken?: boolean; manage?: boolean; noAi?: boolean; home?: boolean } = {}) => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { TelegramSettings } = await import('../src/profile/TelegramSettings.tsx') as typeof import('../src/profile/TelegramSettings.tsx');
    return load(renderToStaticMarkup(createElement(TelegramSettings, {
      profileId: 'p', notify: { telegram: false, minScore: 75, ...notify }, onChange: () => undefined,
      configured: false, hasToken: opts.hasToken ?? true, dirty: false, manage: opts.manage ?? true, go: () => undefined,
      noAi: opts.noAi, home: opts.home,
    })));
  };

  it('without a bot: a link to Impostazioni for whoever manages Job Radar, who sets it up for a member (#164)', async () => {
    let $ = await render({}, { hasToken: false });
    assert.equal($('button.link').text(), 'Impostazioni → Telegram');
    $ = await render({}, { hasToken: false, manage: false });
    assert.equal($('button.link').length, 0);
    assert.match($('p.muted').first().text(), /lo imposta chi lo gestisce/);
  });

  it('offers «Collega Telegram» first, and a channel as the other way', async () => {
    const $ = await render({});
    const buttons = $('button').toArray().map((b) => $(b).text());
    assert.ok(buttons.includes('Collega Telegram'));
    assert.equal($('select').first().closest('label').find('span').first().text(), 'Oppure un canale');
  });

  it('without any AI, says that only the daily summary brings postings, and asks for its hour (#225)', async () => {
    const on = { chatId: '555001', telegram: true };
    let $ = await render(on, { noAi: true });
    assert.match($('label.check').first().text(), /^Invia i nuovi annunci su Telegram$/);
    assert.equal($('input[type=range]').length, 0, 'no score threshold: nothing has a score');
    assert.equal($('select').first().closest('label').find('small.hint').text(),
      "Senza AI arriva solo il riepilogo del giorno: scegli l'ora qui sopra.");
    assert.doesNotMatch($.text(), /Tocca le stelle|il radar funziona|Rinvia i migliori/);

    $ = await render({ ...on, digestHour: 9 }, { noAi: true, home: true });
    assert.match($.text(), /al massimo 8, i più vicini a casa prima/);
    assert.match($.text(), /quanto dista ogni annuncio da casa/);
    $ = await render({ ...on, digestHour: 9, brief: true }, { noAi: true });
    assert.match($.text(), /al massimo 8, i più recenti prima/);
    assert.match($.text(), /niente distanza da casa/);

    // With an AI, the threshold and the message per posting as before
    $ = await render(on);
    assert.equal($('input[type=range]').length, 1);
    assert.match($.text(), /il radar funziona/);
    assert.doesNotMatch($.text(), /Senza AI/);
  });

  it('once linked, says where the alerts go and offers «Scollega», without the channel picker', async () => {
    const $ = await render({ chatId: '555001', telegram: true });
    assert.match($('.field').first().text(), /chat privata con il bot/);
    assert.ok($('button').toArray().some((b) => $(b).text() === 'Scollega'));
    assert.equal($('select').toArray().some((s) => $(s).closest('label').text().includes('Oppure un canale')), false);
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
