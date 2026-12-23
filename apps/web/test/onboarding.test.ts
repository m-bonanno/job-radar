import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  hideSteps, missingText, onboardingSteps, onboardingView, openRequired, setupStepIds, SETUP_TITLE, stepsHidden, type OnboardingState,
} from '../src/lib/onboarding.ts';

// «Primi passi» above the jobs in the web UI (lib/onboarding.ts): the same steps as the guide, counted alike

const state = (s: Partial<Omit<OnboardingState, 'telegram'>> & { telegram?: Partial<OnboardingState['telegram']> } = {}): OnboardingState => ({
  model: true, source: true, cv: true, home: true, ...s,
  telegram: { token: true, configured: true, ownChat: false, on: true, ...s.telegram },
});
const step = (s: OnboardingState, id: string) => onboardingSteps(s).find((x) => x.id === id)!;

describe('onboarding steps', () => {
  it('lead each step to its section', () => {
    const where = onboardingSteps(state({ telegram: { token: false } })).map((s) => `${s.id}:${s.tab}#${s.section}`);
    assert.deepEqual(where, [
      'cv:profile#curriculum', 'model:settings#modello', 'source:settings#fonti', 'home:profile#dove', 'telegram:settings#telegram',
    ]);
  });

  it('are the same list for the box and the guide: the AI and the sources only for whoever manages Job Radar', () => {
    assert.deepEqual(setupStepIds(true, false), ['cv', 'model', 'source', 'home', 'telegram']);
    assert.deepEqual(setupStepIds(true, true), ['cv', 'source', 'home', 'telegram'], 'no AI to install with the AI on the internet');
    assert.deepEqual(setupStepIds(false, false), ['cv', 'home', 'telegram']);
  });

  it('count Telegram only when a bot, a channel and the alerts are all on', () => {
    assert.equal(step(state(), 'telegram').done, true);
    // A profile with its own channel needs no channel in Impostazioni
    assert.equal(step(state({ telegram: { configured: false, ownChat: true } }), 'telegram').done, true);
    // Alerts left on after the bot was removed
    assert.equal(step(state({ telegram: { token: false } }), 'telegram').done, false);
    assert.equal(step(state({ telegram: { configured: false } }), 'telegram').done, false);
  });

  it('send to Impostazioni until there is a bot, then to Profilo to link a private chat and turn the alerts on', () => {
    const noBot = step(state({ telegram: { token: false, on: false } }), 'telegram');
    assert.deepEqual([noBot.tab, noBot.section], ['settings', 'telegram']);
    const noChat = step(state({ telegram: { configured: false, on: false } }), 'telegram');
    assert.deepEqual([noChat.done, noChat.tab, noChat.section], [false, 'profile', 'avvisi']);
    assert.match(noChat.hint, /La chat con il bot si collega in Profilo → Avvisi/);
    const off = step(state({ telegram: { on: false } }), 'telegram');
    assert.deepEqual([off.done, off.tab, off.section], [false, 'profile', 'avvisi']);
    assert.equal(off.text, 'Ricevi gli annunci su Telegram');
  });

  it('ask to install the AI, with the header\'s verb: Ollama first while it never answered, to open it once it did', () => {
    const install = step(state({ model: false, ollamaOff: 'install' }), 'model');
    assert.deepEqual(
      [install.done, install.optional, install.text, install.tab, install.section],
      [false, false, "Installa l'AI", 'settings', 'modello'],
    );
    assert.match(install.hint, /Prima serve Ollama.*i passi sono in Impostazioni → Modello AI/);
    const open = step(state({ model: false, ollamaOff: 'open' }), 'model');
    assert.deepEqual([open.done, open.text], [false, 'Apri Ollama']);
    assert.match(open.hint, /forse è chiuso/);
    const model = step(state({ model: false }), 'model');
    assert.deepEqual([model.done, model.text], [false, "Installa l'AI"]);
    assert.match(model.hint, /Il modello si scarica in Impostazioni → Modello AI/);
    // The source's verb is the status icon's too: «Nessuna fonte accesa»
    assert.equal(step(state(), 'source').text, 'Accendi una fonte');
  });

  it('have no AI step for a profile on the AI on the internet, with or without Ollama', () => {
    for (const ollamaOff of [undefined, 'install'] as const) {
      const steps = onboardingSteps(state({ model: false, cloudAi: true, ollamaOff }));
      assert.ok(!steps.some((s) => s.id === 'model'));
      assert.equal(onboardingView(steps, false), null, 'nothing left to do');
    }
  });

  it('say why first and where last: a row too short for both cuts the place (#315)', () => {
    const states = [
      state({ cv: false, model: false, source: false, home: false, telegram: { token: false } }),
      state({ model: false, ollamaOff: 'install' }), state({ model: false, ollamaOff: 'open' }),
      state({ telegram: { configured: false } }), state({ telegram: { on: false } }),
    ];
    const open = states.flatMap((s) => [...onboardingSteps(s), ...onboardingSteps(s, false)]).filter((x) => !x.done);
    const hints = new Set(open.map((x) => x.hint));
    assert.equal(hints.size, 10, 'every one there is');
    for (const hint of hints) {
      assert.doesNotMatch(hint, /^(Profilo|Impostazioni) →/);
      assert.match(hint, /(Profilo|Impostazioni) → [^.:]+\.$/);
    }
  });

  it('leave Impostazioni to whoever manages Job Radar: a member sees only the steps of their own Profilo', () => {
    const member = (s: OnboardingState) => onboardingSteps(s, false);
    const noBot = member(state({ model: false, source: false, telegram: { token: false } }));
    assert.deepEqual(noBot.map((x) => x.id), ['cv', 'home', 'telegram']);
    // Telegram without a bot yet: whoever manages Job Radar creates it, then the member links it in Profilo
    const telegram = noBot.find((x) => x.id === 'telegram')!;
    assert.deepEqual([telegram.done, telegram.tab, telegram.section, telegram.guide], [false, 'profile', 'avvisi', true]);
    assert.match(telegram.hint, /lo crea chi gestisce Job Radar/);
    assert.deepEqual(member(state({ telegram: { configured: false } })).map((x) => x.id), ['cv', 'home', 'telegram']);
  });
});

describe('onboarding box', () => {
  it('is «Primi passi», like the guide', () => {
    assert.equal(SETUP_TITLE, 'Primi passi');
  });

  it('shows every step while a required one is open, and cannot be hidden then', () => {
    const steps = onboardingSteps(state({ cv: false, home: false }));
    for (const hidden of [false, true]) {
      const view = onboardingView(steps, hidden);
      assert.equal(view?.required, true);
      assert.equal(view?.steps.length, 5);
      assert.equal(view?.canHide, false);
    }
  });

  it('keeps only the open optional steps once the required ones are done, until hidden', () => {
    const steps = onboardingSteps(state({ home: false, telegram: { on: false } }));
    const view = onboardingView(steps, false);
    assert.equal(view?.required, false);
    assert.deepEqual(view?.steps.map((s) => s.id), ['home', 'telegram']);
    assert.equal(view?.canHide, true);
    assert.equal(onboardingView(steps, true), null);
    assert.deepEqual(onboardingView(onboardingSteps(state({ home: false })), false)?.steps.map((s) => s.id), ['home']);
  });

  it('counts the steps done, then the optional ones left, and offers the first one still open, in the guide\'s order (#159, #315)', () => {
    const view = onboardingView(onboardingSteps(state({ model: false, cv: false, home: false })), false);
    assert.equal(view?.progress, '2 di 5 fatti');
    assert.equal(view?.next.id, 'cv');
    const later = onboardingView(onboardingSteps(state({ home: false, telegram: { on: false } })), false);
    assert.equal(later?.progress, '2 facoltativi');
    assert.equal(later?.next.id, 'home');
    assert.equal(onboardingView(onboardingSteps(state({ home: false })), false)?.progress, '1 facoltativo');
  });

  it('opens «Primi passi» where it has a screen, and the section for the Telegram switch', () => {
    const guided = (s: OnboardingState) => onboardingSteps(s).filter((x) => x.guide).map((x) => x.id);
    assert.deepEqual(guided(state({ telegram: { token: false } })), ['cv', 'model', 'source', 'home', 'telegram'], 'the bot: the guide says how');
    assert.deepEqual(guided(state({ telegram: { configured: false } })), ['cv', 'model', 'source', 'home', 'telegram'], 'the link to the chat');
    assert.deepEqual(guided(state({ telegram: { on: false } })), ['cv', 'model', 'source', 'home'], 'linked, alerts off: Profilo');
  });

  it('goes away when everything is done', () => {
    assert.equal(onboardingView(onboardingSteps(state()), false), null);
  });

  it('names the required steps it still shows, for the header not to repeat them (#248)', () => {
    assert.deepEqual(openRequired(onboardingSteps(state({ cv: false, source: false, home: false }))), ['cv', 'source']);
    // The AI on the internet: no AI step, so the header still says the AI another profile waits for
    assert.deepEqual(openRequired(onboardingSteps(state({ cv: false, model: false, cloudAi: true }))), ['cv']);
    assert.deepEqual(openRequired(onboardingSteps(state({ home: false }))), [], 'optional steps only');
    assert.deepEqual(openRequired(undefined), []);
  });
});

describe('the guide\'s last screen', () => {
  it('says what is still missing, never «Fatto» while a required step is open (#248)', () => {
    assert.equal(missingText(onboardingSteps(state({ cv: false }))), 'Manca ancora un passo');
    assert.equal(missingText(onboardingSteps(state({ cv: false, model: false, source: false }))), 'Mancano ancora 3 passi');
    // Only optional steps open: ready
    assert.equal(missingText(onboardingSteps(state({ home: false }))), 'Tutto pronto');
    assert.equal(missingText(onboardingSteps(state())), 'Tutto pronto');
  });
});

describe('«Nascondi» and «Mostra di nuovo i primi passi»', () => {
  afterEach(() => Reflect.deleteProperty(globalThis, 'localStorage'));

  it('keep the choice per profile in this browser, and nothing breaks when the browser keeps nothing', () => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true, writable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
    assert.equal(stepsHidden('p1'), false);
    hideSteps('p1', true);
    assert.equal(stepsHidden('p1'), true);
    assert.equal(stepsHidden('p2'), false);
    hideSteps('p1', false);
    assert.equal(stepsHidden('p1'), false);
    assert.equal(store.size, 0);
    Reflect.deleteProperty(globalThis, 'localStorage');
    assert.equal(stepsHidden('p1'), false);
    assert.doesNotThrow(() => hideSteps('p1', true));
  });
});
