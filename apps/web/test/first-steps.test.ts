import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { ReactElement, ReactNode } from 'react';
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
/** `keyed`: Jooble's key is there, switched off or on; without it, as on a new install, it waits for one */
const status = (token: boolean, sources = ['freehire'], keyed = sources.includes('jooble')) => ({
  telegram: { token, configured: false },
  llm: { healthy: true },
  sources: [
    { id: 'freehire', label: 'freehire', enabled: sources.includes('freehire'), health: { state: sources.includes('freehire') ? 'ok' : 'off' } },
    { id: 'jooble', label: 'Jooble', enabled: sources.includes('jooble'), health: { state: sources.includes('jooble') ? 'ok' : keyed ? 'off' : 'nokey' } },
  ],
}) as unknown as Status;
// The box's steps, as hooks/useOnboarding.ts makes them: nothing done yet but the AI
const setup = (s: Partial<OnboardingState> = {}, manage = true) => onboardingSteps({
  model: true, source: true, cv: false, home: false, telegram: { token: false, configured: false, ownChat: false, on: false }, ...s,
}, manage);

async function screen(step: FirstStepId, opts: {
  manage?: boolean; p?: Profile; token?: boolean; sources?: string[]; keyed?: boolean; steps?: ReturnType<typeof setup>;
} = {}) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('./markup.ts');
  const { FirstSteps } = await import('../src/profile/FirstSteps.tsx');
  const none = () => undefined;
  const manage = opts.manage ?? true;
  return load(renderToStaticMarkup(createElement(FirstSteps, {
    profile: opts.p ?? profile(), status: status(opts.token ?? false, opts.sources, opts.keyed), manage,
    steps: 'steps' in opts ? opts.steps : setup({}, manage), step, onStep: none, onSaved: none, onClose: none, go: none,
    onRefresh: async () => undefined,
  })));
}
/** The way on and back: the last row of a screen */
const nav = ($: ReturnType<typeof load>) => $('.section').children().last();
const buttons = ($: ReturnType<typeof load>, where?: string) => (where ? $(where) : nav($)).find('button').map((_, b) => $(b).text()).get();
/** How a step stands: what is written after the tick */
const ticked = ($: ReturnType<typeof load>) => $('[aria-hidden=true]').filter((_, t) => $(t).text() === '✓ ').parent().text().slice(2);
const links = ($: ReturnType<typeof load>) => $('li a').map((_, a) => $(a).text()).get();
/** The strong buttons of a screen: one at most */
const strong = ($: ReturnType<typeof load>) => $('[data-variant=primary]').map((_, b) => $(b).text()).get();
const bar = ($: ReturnType<typeof load>) => {
  const b = $('[role=progressbar]');
  return [b.attr('aria-valuenow'), b.attr('aria-valuemax'), b.attr('aria-valuetext')];
};

describe('«Primi passi»', () => {
  it('go through the CV, the AI, the sources, the home and Telegram, then say what is left; a member has no AI or sources', () => {
    assert.deepEqual(firstSteps(true).map((s) => s.id), ['cv', 'model', 'source', 'home', 'telegram', 'done']);
    assert.deepEqual(firstSteps(true, 'anthropic').map((s) => s.id), ['cv', 'source', 'home', 'telegram', 'done'], 'Claude: nothing to download');
    assert.deepEqual(firstSteps(false).map((s) => s.id), ['cv', 'home', 'telegram', 'done']);
    const steps = firstSteps(true);
    assert.equal(stepLabel(0, steps), 'Passo 1 di 5');
    assert.equal(stepLabel(4, steps), 'Passo 5 di 5');
    assert.equal(stepLabel(5, steps), 'Riepilogo');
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
    assert.equal($('h2').prev().text(), 'Passo 1 di 5');
    assert.deepEqual(buttons($), ['Salta per ora']);
    $ = await screen('model');
    assert.equal($('h2').text(), "L'AI che valuta gli annunci");
    assert.match($.text(), /Usa un'AI su internet/);
    assert.deepEqual(buttons($), ['Indietro', 'Avanti'], 'the AI is installed');
    assert.ok(nav($).find('button[data-variant=primary]').length);
    assert.deepEqual(buttons(await screen('cv', { steps: undefined })), ['Avanti'], 'not known yet');
    // A member has no AI screen: the guide kept there goes on to the next step
    assert.equal((await screen('model', { manage: false }))('h2').text(), 'Casa');
  });

  it('count the steps done, not the screens gone through: a skipped one doesn\'t move the bar (#315)', async () => {
    // Nothing done but the AI and the source, on every screen up to the last one
    for (const { id } of firstSteps(true)) assert.deepEqual(bar(await screen(id)), ['2', '5', '2 di 5 fatti'], id);
    assert.deepEqual(bar(await screen('cv', { steps: setup({ cv: true }) })), ['3', '5', '3 di 5 fatti'], 'done on the first screen');
    const $ = await screen('home', { steps: undefined });
    assert.equal($('[role=progressbar]').length, 0, 'no made-up count while it isn\'t known');
    assert.match($('.section').text(), /^Primi passi/);
  });

  it('have one strong button a screen: the step\'s while it isn\'t done, then «Avanti» (#315)', async () => {
    const none = { model: false, source: false };
    assert.deepEqual(strong(await screen('cv')), ['Aggiungi un CV (PDF)']);
    assert.deepEqual(strong(await screen('cv', { p: profile({ cvFiles: ['cv.pdf'] }), steps: setup({ cv: true }) })), ['Avanti']);
    assert.deepEqual(strong(await screen('source', { sources: [], steps: setup(none) })), ['Accendi freehire']);
    assert.deepEqual(strong(await screen('source')), ['Avanti']);
    assert.deepEqual(strong(await screen('home')), [], 'its field first');
    assert.deepEqual(strong(await screen('telegram')), ['Crea il bot']);
    assert.deepEqual(strong(await screen('telegram', { token: true })), ['Collega Telegram']);
    // Done through a channel: linking the chat would move the postings there, so it isn't the way on
    const channel = await screen('telegram', {
      token: true, p: profile({ notify: { telegram: true } as Profile['notify'] }),
      steps: setup({ telegram: { token: true, configured: true, ownChat: false, on: true } }),
    });
    assert.deepEqual(strong(channel), ['Avanti']);
    assert.match(ticked(channel), /arrivano già in un canale.*non più nel canale/);
    // Linked to the private chat (an id with no minus sign): the postings arrive only with the alerts on
    const chat = (telegram: boolean) => screen('telegram', { token: true, p: profile({ notify: { telegram, chatId: '42' } as Profile['notify'] }) });
    assert.match(ticked(await chat(true)), /gli annunci arrivano nella chat privata/);
    assert.match((await chat(false))('.section').text(), /è collegata, ma gli avvisi sono spenti/);
    assert.deepEqual(strong(await screen('done')), ['Carica il CV'], 'what is still needed');
    assert.deepEqual(strong(await screen('done', { steps: setup({ cv: true }) })), ['Vai agli annunci'], 'only optional ones left');
    const skip = nav(await screen('cv')).find('button').last();
    assert.equal(skip.attr('data-variant'), 'flat', 'skipping is the light one');
  });

  it('end with what is still missing and the box\'s list, never «Fatto» while a step is open (#248)', async () => {
    let $ = await screen('done');
    assert.equal($('h2').text(), 'Manca ancora un passo');
    assert.equal($('h2').prev().text(), 'Riepilogo');
    assert.match($('.section').text(), /resta sopra gli annunci, in «Primi passi»/);
    assert.equal($('ol li').length, 5, 'the list open');
    assert.equal($('h2').length, 1, 'no second title');
    assert.deepEqual(buttons($), ['Indietro', 'Vai agli annunci']);
    $ = await screen('done', { steps: setup({ cv: true, home: true }) });
    assert.equal($('h2').text(), 'Tutto pronto');
    assert.deepEqual(bar($), ['4', '5', '4 di 5 fatti'], 'Telegram is optional');
    $ = await screen('done', { steps: undefined });
    assert.equal($('h2').text(), 'Tutto pronto');
  });

  it('show which sources are on; with none, turn on the one that asks for no key (#315)', async () => {
    let $ = await screen('source');
    assert.equal($('h2').text(), 'Dove cercare gli annunci');
    assert.equal(ticked($), 'Accesa: freehire.');
    assert.ok(buttons($, '.section').includes('Accendi altre fonti'));
    assert.ok(!buttons($, '.section').includes('Accendi freehire'));
    assert.match($('.section').text(), /Le altre sono in Impostazioni → Fonti degli annunci/, 'where the button goes');
    $ = await screen('source', { sources: ['freehire', 'jooble'] });
    assert.equal(ticked($), 'Accese: freehire, Jooble.');
    $ = await screen('source', { sources: [], steps: setup({ source: false }) });
    assert.match($('[role=status]').text(), /Nessuna fonte accesa/);
    assert.equal(ticked($), '');
    assert.deepEqual(buttons($, '.section').slice(1, 4), ['Accendi freehire', 'Salva', 'Vedi le altre fonti'], '«Salva» is Jooble\'s key');
    assert.equal($('a[href="https://freehire.me/terms"]').length, 1, 'its terms, before it is turned on');
    assert.deepEqual(buttons($), ['Indietro', 'Salta per ora']);
  });

  it('ask for Jooble\'s key while it is missing: freehire alone may find nothing', async () => {
    const jooble = ($: ReturnType<typeof load>) => $('h3').filter((_, h) => $(h).text() === 'Aggiungi anche Jooble').parent();
    for (const sources of [['freehire'], []]) {
      const box = jooble(await screen('source', { sources }));
      assert.equal(box.length, 1, `on: ${sources.join() || 'none'}`);
      assert.match(box.text(), /Con il solo freehire.*pochi o nessuno/);
      assert.equal(box.find('label').text(), 'Chiave Jooble');
      assert.equal(box.find('input').attr('type'), 'password');
      assert.equal(box.find('a[href="https://it.jooble.org/api/about"]').length, 1, 'where to ask for it');
      assert.match(box.text(), /arriva per email.*Impostazioni → Fonti degli annunci/, 'and where it goes when it comes later');
    }
    assert.equal(jooble(await screen('source', { sources: ['freehire', 'jooble'] })).length, 0, 'on');
    assert.equal(jooble(await screen('source', { keyed: true })).length, 0, 'switched off by hand: its key is there');
  });

  it('save the home address alone and say whether it was found', async () => {
    const $ = await screen('home');
    assert.equal($('h2').text(), 'Casa');
    assert.equal($('input[autocomplete=street-address]').length, 1);
    assert.ok($('button[type=submit]').is('[disabled], [aria-disabled=true]'), 'nothing to save yet');
    // The coordinates are behind a link: the address stays the default (#286)
    assert.equal($('button[aria-expanded=false]').text(), 'Incolla le coordinate');
    assert.equal($('form input').length, 1);
    const found = await screen('home', { p: profile({ home: { address: 'Via Roma 1, Rho', lat: 45.5, lon: 9.0, found: 'Via Roma, Rho' } }) });
    assert.equal(ticked(found), 'Trovato: Via Roma, Rho');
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
    assert.match(ticked($), /^Collegato/);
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
    const { renderToStaticMarkup } = await import('./markup.ts');
    const { GettingStarted } = await import('../src/jobs/GettingStarted.tsx');
    const none = () => undefined;
    return load(renderToStaticMarkup(createElement(GettingStarted, { steps, go: none, onGuide: none, hidden, onHide: none })));
  }

  it('is one row: «Primi passi» with the guide\'s count, which opens the steps, and the next one\'s button (#315)', async () => {
    const $ = await box(setup());
    assert.equal($('h2').text(), 'Primi passi · 2 di 5 fatti');
    assert.equal($('h2 button').attr('aria-expanded'), 'false');
    assert.deepEqual(strong($), ['Carica il CV']);
    assert.deepEqual(buttons($, 'body'), ['Primi passi · 2 di 5 fatti', 'Carica il CV'], 'closed, and no «Nascondi» while a required step is open');
  });

  it('says how many are left, once only optional steps are; can be hidden, and is gone then', async () => {
    const left = setup({ cv: true });
    const $ = await box(left);
    assert.equal($('h2').text(), 'Primi passi · 2 facoltativi');
    assert.deepEqual(buttons($, 'body').slice(1), ["Scrivi l'indirizzo di casa", 'Nascondi']);
    assert.deepEqual(strong($), [], 'nothing left that is needed');
    assert.equal((await box(left, true))('body').html(), '');
    assert.equal((await box(undefined))('body').html(), '');
  });

  type Part = ReactElement<{ children?: ReactNode; className?: string; onClick?: () => void }>;
  /** The box's elements as React has them: the list still closed (not in the page yet), and what a button does */
  async function parts(steps: ReturnType<typeof setup>, opened: string[] = []): Promise<Part[]> {
    const { createElement, isValidElement } = await import('react');
    const { renderToStaticMarkup } = await import('./markup.ts');
    const { GettingStarted } = await import('../src/jobs/GettingStarted.tsx');
    let box: ReactNode;
    renderToStaticMarkup(createElement(() => {
      box = GettingStarted({ steps, onGuide: (step) => opened.push(`guide ${step}`), go: (tab, section) => opened.push(`${tab} ${section}`) });
      return null;
    }));
    const all = (node: ReactNode): Part[] => (Array.isArray(node) ? node.flatMap(all)
      : isValidElement<Part['props']>(node) ? [node, ...all(node.props.children)] : []);
    return all(box);
  }

  it('opens the list of the steps, each still open with why: all of them, then only the optional ones left', async () => {
    const { renderToStaticMarkup } = await import('./markup.ts');
    const { Disclosure } = await import('@viraui/react');
    const list = async (steps: ReturnType<typeof setup>) =>
      load(renderToStaticMarkup((await parts(steps))
        .find((e) => e.type === Disclosure.Panel)!.props.children));
    let $ = await list(setup());
    assert.deepEqual(links($), ['Carica il CV', "Scrivi l'indirizzo di casa", 'Ricevi gli annunci su Telegram']);
    assert.equal($('li:contains(Fatto: )').length, 2);
    assert.match($('li').first().text(), /L'AI lo legge per capire quanto ogni annuncio è adatto/, 'why, which a phone says only here');
    $ = await list(setup({ cv: true }));
    assert.deepEqual(links($), ["Scrivi l'indirizzo di casa", 'Ricevi gli annunci su Telegram']);
    assert.equal($('p').first().text(), 'Job Radar è pronto. Questi passi sono facoltativi.');
  });

  it('opens the next step in the guide, or its section when the guide has no screen for it', async () => {
    const opened: string[] = [];
    const press = async (steps: ReturnType<typeof setup>, words: string) =>
      (await parts(steps, opened)).find((e) => e.props.onClick && e.props.children === words)!.props.onClick!();
    await press(setup(), 'Carica il CV');
    await press(setup({ cv: true, home: true, telegram: { token: true, configured: true, ownChat: false, on: false } }), 'Ricevi gli annunci su Telegram');
    assert.deepEqual(opened, ['guide cv', 'profile avvisi']);
  });
});
