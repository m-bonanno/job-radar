import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import {
  type FirstStepId, firstSteps, forwardText, guideList, homeText, stepIndex, stepLabel, telegramStep,
} from '../src/lib/firstSteps.ts';
import { onboardingSteps, type OnboardingState } from '../src/lib/onboarding.ts';
import type { Profile, Status } from '../../../shared/types.ts';

// «Primi passi» (#113): after a new profile, one thing a screen (lib/firstSteps.ts), and the screens rendered to HTML
// (tsx-loader.ts). Invented data only.
register('./tsx-loader.ts', import.meta.url);

const profile = (p: Partial<Profile> = {}) => ({
  id: 'p1', name: 'Alex Prova', cvFiles: [], notify: { telegram: false }, ...p,
}) as unknown as Profile;
const status = (token: boolean, sources = ['freehire']) => ({
  telegram: { token, configured: false },
  llm: { healthy: true },
  sources: [
    { id: 'freehire', label: 'freehire', enabled: sources.includes('freehire') },
    { id: 'jooble', label: 'Jooble', enabled: sources.includes('jooble') },
  ],
}) as unknown as Status;
// The box's steps, as hooks/useOnboarding.ts makes them: nothing done yet but the AI
const setup = (s: Partial<OnboardingState> = {}, manage = true) => onboardingSteps({
  model: true, source: true, cv: false, home: false, telegram: { token: false, configured: false, ownChat: false, on: false }, ...s,
}, manage);

async function screen(step: FirstStepId, opts: {
  manage?: boolean; p?: Profile; token?: boolean; sources?: string[]; steps?: ReturnType<typeof setup>;
} = {}) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { FirstSteps } = await import('../src/profile/FirstSteps.tsx');
  const none = () => undefined;
  const manage = opts.manage ?? true;
  return load(renderToStaticMarkup(createElement(FirstSteps, {
    profile: opts.p ?? profile(), status: status(opts.token ?? false, opts.sources), manage,
    steps: 'steps' in opts ? opts.steps : setup({}, manage), step, onStep: none, onSaved: none, onClose: none, go: none,
  })));
}
const buttons = ($: ReturnType<typeof load>, where = '.fs-nav') => $(`${where} button`).map((_, b) => $(b).text()).get();

describe('«Primi passi»', () => {
  it('go through the CV, the AI, the sources, the home and Telegram, then say what is left; a member has no AI or sources', () => {
    assert.deepEqual(firstSteps(true).map((s) => s.id), ['cv', 'model', 'source', 'home', 'telegram', 'done']);
    assert.deepEqual(firstSteps(true, 'anthropic').map((s) => s.id), ['cv', 'source', 'home', 'telegram', 'done'], 'Claude: nothing to download');
    assert.deepEqual(firstSteps(false).map((s) => s.id), ['cv', 'home', 'telegram', 'done']);
    const steps = firstSteps(true);
    assert.equal(stepLabel(0, steps), 'Passo 1 di 5');
    assert.equal(stepLabel(4, steps), 'Passo 5 di 5');
    assert.equal(stepLabel(5, steps), 'Riepilogo');
    assert.equal(stepLabel(5, steps, '3 di 5 fatti'), '3 di 5 fatti', 'the box\'s count');
    for (const s of steps) assert.ok(s.title && s.intro, s.id);
    assert.ok(!steps.some((s) => /candidat[ao]/.test(s.intro)), 'gender-neutral');
  });

  it('count the same steps as the box (#248)', () => {
    for (const manage of [true, false]) {
      const guide = firstSteps(manage).filter((s) => s.id !== 'done').map((s) => s.id);
      assert.deepEqual(guide, setup({}, manage).map((s) => s.id), manage ? 'manager' : 'member');
    }
  });

  it('say «Salta per ora» while the step isn\'t done, «Avanti» once it is or while it isn\'t known yet', async () => {
    assert.equal(forwardText(false), 'Salta per ora');
    assert.equal(forwardText(true), 'Avanti');
    assert.equal(forwardText(undefined), 'Avanti');
    let $ = await screen('cv');
    assert.equal($('h2').text(), 'Il curriculum');
    assert.match($('.fs-head p').text(), /Primi passi · Passo 1 di 5/);
    assert.deepEqual(buttons($), ['Salta per ora']);
    assert.ok(!$('.fs-nav button').hasClass('primary'), 'skipping is not the strong button');
    assert.equal($('.fs-dots li').length, 6);
    assert.equal($('.fs-dots li.now').length, 1);
    $ = await screen('model');
    assert.equal($('h2').text(), "L'AI che valuta gli annunci");
    assert.match($.text(), /Leggero/);
    assert.deepEqual(buttons($), ['Indietro', 'Avanti'], 'the AI is installed');
    assert.ok($('.fs-nav button[data-variant=primary]').length);
    assert.deepEqual(buttons(await screen('cv', { steps: undefined })), ['Avanti'], 'not known yet');
    // A member has no AI screen: the guide kept there goes on to the next step
    assert.equal((await screen('model', { manage: false }))('h2').text(), 'Casa');
  });

  it('end with what is still missing and the box\'s list, never «Fatto» while a step is open (#248)', async () => {
    let $ = await screen('done');
    assert.equal($('h2').text(), 'Manca ancora un passo');
    assert.match($('.fs-head p').text(), /Primi passi · 2 di 5 fatti/);
    assert.match($('.hint').first().text(), /resta sopra gli annunci, in «Primi passi»/);
    assert.equal($('.getting-started details[open]').length, 1, 'the list open');
    assert.equal($('.gs-head').length, 0, 'no second title');
    assert.deepEqual(buttons($), ['Indietro', 'Vai agli annunci']);
    $ = await screen('done', { steps: setup({ cv: true, home: true }) });
    assert.equal($('h2').text(), 'Tutto pronto');
    assert.match($('.fs-head p').text(), /Primi passi · 4 di 5 fatti/, 'Telegram is optional');
    $ = await screen('done', { steps: undefined });
    assert.equal($('h2').text(), 'Tutto pronto');
    assert.match($('.fs-head p').text(), /Primi passi · Riepilogo/);
  });

  it('show which sources are on, and send to Impostazioni → Fonti degli annunci', async () => {
    let $ = await screen('source');
    assert.equal($('h2').text(), 'Dove cercare gli annunci');
    assert.equal($('.home-status.ok').text(), 'Accesa: freehire.');
    assert.ok(buttons($, '.section').includes('Accendi altre fonti'));
    assert.match($('.section').text(), /Si apre Impostazioni → Fonti degli annunci/, 'where the button goes');
    $ = await screen('source', { sources: ['freehire', 'jooble'] });
    assert.equal($('.home-status.ok').text(), 'Accese: freehire, Jooble.');
    $ = await screen('source', { sources: [], steps: setup({ source: false }) });
    assert.match($('.home-status.bad').text(), /Nessuna fonte accesa/);
    assert.ok(buttons($, '.section').includes('Accendi una fonte'));
    assert.deepEqual(buttons($), ['Indietro', 'Salta per ora']);
  });

  it('save the home address alone and say whether it was found', async () => {
    const $ = await screen('home');
    assert.equal($('h2').text(), 'Casa');
    assert.equal($('input[autocomplete=street-address]').length, 1);
    assert.ok($('button[type=submit]').is('[disabled], [aria-disabled=true]'), 'nothing to save yet');
    // The coordinates are behind a link: the address stays the default (#286)
    assert.equal($('button[aria-expanded=false]').text(), 'Hai le coordinate? Incollale qui');
    assert.equal($('form input').length, 1);
    const found = await screen('home', { p: profile({ home: { address: 'Via Roma 1, Rho', lat: 45.5, lon: 9.0, found: 'Via Roma, Rho' } }) });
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
    let $ = await screen('telegram', { token: true });
    assert.equal($('h2').text(), 'Gli annunci sul telefono');
    assert.ok(buttons($, '.section').includes('Collega Telegram'));
    $ = await screen('telegram');
    assert.ok(buttons($, '.section').includes('Crea il bot'));
    $ = await screen('telegram', { manage: false, token: false });
    assert.match($.text(), /lo crea chi gestisce Job Radar/, 'a member asks whoever manages Job Radar');
    $ = await screen('telegram', { p: profile({ notify: { telegram: true, chatId: '123456' } as Profile['notify'] }), token: true });
    assert.match($('.home-status.ok').text(), /^Collegato/);
  });
});

describe('the buttons of the guide', () => {
  it('stay short: ViraUI\'s never wrap, and a long one pushes «Chiudi» off a phone\'s screen', async () => {
    for (const { id } of firstSteps(true)) {
      const $ = await screen(id, { sources: [] });
      for (const label of $('button[data-variant]').map((_, b) => $(b).text()).get()) assert.ok(label.length <= 28, `${id}: «${label}»`);
    }
  });
});

// One order for the guide and the box «Primi passi» (#159)
describe('the guide and the box', () => {
  it('keep a screen by its step, and a step that left the list goes on to the next one', () => {
    const all = firstSteps(true);
    assert.equal(stepIndex(all, 'telegram'), 4);
    const cloud = firstSteps(true, 'deepseek');
    assert.equal(cloud[stepIndex(cloud, 'model')]!.id, 'source');
    assert.equal(cloud[stepIndex(cloud, 'done')]!.id, 'done');
    const member = firstSteps(false);
    assert.equal(member[stepIndex(member, 'source')]!.id, 'home');
  });

  it('name what the guide goes through on the new profile\'s form', () => {
    assert.equal(guideList(true), "il CV, l'AI, le fonti, la casa e Telegram");
    assert.equal(guideList(false), 'il CV, la casa e Telegram');
  });
});

describe('the box above the jobs', () => {
  async function box(steps: ReturnType<typeof setup> | undefined, hidden = false) {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { GettingStarted } = await import('../src/jobs/GettingStarted.tsx');
    const none = () => undefined;
    return load(renderToStaticMarkup(createElement(GettingStarted, { steps, go: none, onGuide: none, hidden, onHide: none })));
  }

  it('is titled «Primi passi» with the guide\'s count, and offers the next step', async () => {
    const $ = await box(setup());
    assert.equal($('.gs-head h2').text(), 'Primi passi · 2 di 5 fatti');
    assert.equal($('.gs-next [data-variant=primary]').text(), 'Carica il CV');
    assert.equal($('.gs-head button').length, 0, 'no «Nascondi» while a required step is open');
    assert.equal($('details li').length, 5);
  });

  it('can be hidden once only optional steps are left, and is gone then', async () => {
    const left = setup({ cv: true });
    assert.deepEqual((await box(left))('.gs-head button').map((_, b) => b.attribs.class).get(), ['link small']);
    assert.equal((await box(left, true))('body').html(), '');
    assert.equal((await box(undefined))('body').html(), '');
  });
});
