import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { firstSteps, homeText, stepLabel, telegramStep } from '../src/lib/firstSteps.ts';
import type { Profile, Status } from '../../../shared/types.ts';

// «Primi passi» (#113): after a new profile, one thing a screen (lib/firstSteps.ts), and the screens rendered to HTML
// (tsx-loader.ts). Invented data only.
register('./tsx-loader.ts', import.meta.url);

const profile = (p: Partial<Profile> = {}) => ({
  id: 'p1', name: 'Alex Prova', cvFiles: [], notify: { telegram: false }, ...p,
}) as unknown as Profile;
const status = (token: boolean) => ({ telegram: { token, configured: false }, llm: { healthy: true } }) as unknown as Status;

async function screen(step: number, opts: { manage?: boolean; p?: Profile; token?: boolean } = {}) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { FirstSteps } = await import('../src/profile/FirstSteps.tsx');
  const none = () => undefined;
  return load(renderToStaticMarkup(createElement(FirstSteps, {
    profile: opts.p ?? profile(), status: status(opts.token ?? false), manage: opts.manage ?? true, step,
    onStep: none, onSaved: none, onClose: none, go: none,
  })));
}

describe('«Primi passi»', () => {
  it('go through the CV, the AI, the home and Telegram, then say what is left; a member has no AI step', () => {
    assert.deepEqual(firstSteps(true).map((s) => s.id), ['cv', 'ai', 'home', 'telegram', 'done']);
    assert.deepEqual(firstSteps(false).map((s) => s.id), ['cv', 'home', 'telegram', 'done']);
    const steps = firstSteps(true);
    assert.equal(stepLabel(0, steps), 'Passo 1 di 4');
    assert.equal(stepLabel(3, steps), 'Passo 4 di 4');
    assert.equal(stepLabel(4, steps), 'Fatto');
    for (const s of steps) assert.ok(s.title && s.intro, s.id);
    assert.ok(!steps.some((s) => /candidat[ao]/.test(s.intro)), 'gender-neutral');
  });

  it('show one step a screen, with «Avanti» whether it was done or not, and «Indietro» after the first', async () => {
    let $ = await screen(0);
    assert.equal($('h2').text(), 'Il curriculum');
    assert.match($('.fs-head p').text(), /Primi passi · Passo 1 di 4/);
    assert.deepEqual($('.fs-nav button').map((_, b) => $(b).text()).get(), ['Avanti']);
    assert.equal($('.fs-dots li').length, 5);
    assert.equal($('.fs-dots li.now').length, 1);
    $ = await screen(1);
    assert.equal($('h2').text(), "L'AI che valuta gli annunci");
    assert.match($.text(), /Leggero/);
    assert.deepEqual($('.fs-nav button').map((_, b) => $(b).text()).get(), ['Indietro', 'Avanti']);
    $ = await screen(4);
    assert.equal($('h2').text(), 'Fatto');
    assert.deepEqual($('.fs-nav button').map((_, b) => $(b).text()).get(), ['Indietro', 'Vai agli annunci']);
    // A step past the end is the last one
    assert.equal((await screen(9))('h2').text(), 'Fatto');
  });

  it('save the home address alone and say whether it was found', async () => {
    const $ = await screen(2);
    assert.equal($('h2').text(), 'Casa');
    assert.equal($('input[autocomplete=street-address]').length, 1);
    assert.ok($('button[type=submit]').is('[disabled]'), 'nothing to save yet');
    const found = await screen(2, { p: profile({ home: { address: 'Via Roma 1, Rho', lat: 45.5, lon: 9.0, found: 'Via Roma, Rho' } }) });
    assert.equal(found('.home-status.ok').text(), 'Trovato: Via Roma, Rho');
    assert.deepEqual(homeText({ address: 'Via Inventata 99' }), { ok: false, text: 'Indirizzo non trovato: controlla via e numero civico' });
    assert.equal(homeText(undefined), null);
    assert.equal(homeText({ address: 'Via Roma 1', lat: 1, lon: 2, pinned: true })?.text, 'Punto di casa messo da te');
  });

  it('link Telegram when there is a bot, or send whoever manages Job Radar to set it up', async () => {
    assert.equal(telegramStep({ token: true, privateChat: false, manage: false }), 'link');
    assert.equal(telegramStep({ token: false, privateChat: false, manage: true }), 'bot');
    assert.equal(telegramStep({ token: false, privateChat: false, manage: false }), 'ask');
    assert.equal(telegramStep({ token: true, privateChat: true, manage: true }), 'linked');
    let $ = await screen(3, { token: true });
    assert.equal($('h2').text(), 'Gli annunci sul telefono');
    assert.ok($('button').map((_, b) => $(b).text()).get().includes('Collega Telegram'));
    $ = await screen(3);
    assert.ok($('button').map((_, b) => $(b).text()).get().includes('Crea il bot in Impostazioni → Telegram'));
    $ = await screen(2, { manage: false, token: false });
    assert.match($.text(), /lo imposta chi lo gestisce/, 'a member\'s third screen is Telegram');
    $ = await screen(3, { p: profile({ notify: { telegram: true, chatId: '123456' } as Profile['notify'] }), token: true });
    assert.match($('.home-status.ok').text(), /^Collegato/);
  });
});
