import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { onboardingSteps, onboardingView, type OnboardingState } from '../src/lib/onboarding.ts';

// «Per iniziare» above the jobs in the web UI (lib/onboarding.ts)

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
    assert.match(noChat.hint, /Collega Telegram/);
    const off = step(state({ telegram: { on: false } }), 'telegram');
    assert.deepEqual([off.done, off.tab, off.section], [false, 'profile', 'avvisi']);
    assert.equal(off.text, 'Ricevi gli annunci su Telegram');
  });

  it('ask to install Ollama while it never answered, to open it once it did, then to download the model', () => {
    const install = step(state({ model: false, ollamaOff: 'install' }), 'model');
    assert.deepEqual(
      [install.done, install.optional, install.text, install.tab, install.section],
      [false, false, 'Installa e apri Ollama', 'settings', 'modello'],
    );
    assert.match(install.hint, /i passi per questo computer/);
    const open = step(state({ model: false, ollamaOff: 'open' }), 'model');
    assert.deepEqual([open.done, open.text], [false, 'Apri Ollama']);
    assert.match(open.hint, /forse è chiuso/);
    assert.deepEqual([step(state({ model: false }), 'model').done, step(state({ model: false }), 'model').text], [false, 'Scarica il modello AI']);
  });

  it('need no model for a profile on the AI on the internet, with or without Ollama', () => {
    assert.equal(step(state({ model: false, cloudAi: true }), 'model').done, true);
    assert.equal(step(state({ model: false, cloudAi: true, ollamaOff: 'install' }), 'model').done, true);
    const steps = onboardingSteps(state({ model: false, cloudAi: true }));
    assert.equal(onboardingView(steps, false), null, 'nothing left to do');
  });

  it('leave Impostazioni to whoever manages Job Radar: a member sees only the steps in their own Profilo', () => {
    const member = (s: OnboardingState) => onboardingSteps(s, false).map((x) => x.id);
    assert.deepEqual(member(state({ model: false, source: false, telegram: { token: false } })), ['cv', 'home']);
    assert.deepEqual(member(state({ telegram: { configured: false } })), ['cv', 'home', 'telegram']);
  });
});

describe('onboarding box', () => {
  it('shows every step while a required one is open, and cannot be hidden then', () => {
    const steps = onboardingSteps(state({ cv: false, home: false }));
    for (const hidden of [false, true]) {
      const view = onboardingView(steps, hidden);
      assert.equal(view?.title, 'Per iniziare');
      assert.equal(view?.steps.length, 5);
      assert.equal(view?.canHide, false);
    }
  });

  it('keeps only the open optional steps once the required ones are done, until hidden', () => {
    const steps = onboardingSteps(state({ home: false, telegram: { on: false } }));
    const view = onboardingView(steps, false);
    assert.equal(view?.title, 'Per completare');
    assert.deepEqual(view?.steps.map((s) => s.id), ['home', 'telegram']);
    assert.equal(view?.canHide, true);
    assert.equal(onboardingView(steps, true), null);
    assert.deepEqual(onboardingView(onboardingSteps(state({ home: false })), false)?.steps.map((s) => s.id), ['home']);
  });

  it('counts the steps done and offers the first one still open, in the guide\'s order (#159)', () => {
    const view = onboardingView(onboardingSteps(state({ model: false, cv: false, home: false })), false);
    assert.equal(view?.progress, '2 di 5 fatti');
    assert.equal(view?.next.id, 'cv');
    const later = onboardingView(onboardingSteps(state({ home: false, telegram: { on: false } })), false);
    assert.equal(later?.progress, '3 di 5 fatti');
    assert.equal(later?.next.id, 'home');
  });

  it('opens «Primi passi» where it has a screen, and the section for the sources and the Telegram switch', () => {
    const guided = (s: OnboardingState) => onboardingSteps(s).filter((x) => x.guide).map((x) => x.id);
    assert.deepEqual(guided(state({ telegram: { token: false } })), ['cv', 'model', 'home', 'telegram'], 'the bot: the guide says how');
    assert.deepEqual(guided(state({ telegram: { configured: false } })), ['cv', 'model', 'home', 'telegram'], 'the link to the chat');
    assert.deepEqual(guided(state({ telegram: { on: false } })), ['cv', 'model', 'home'], 'linked, alerts off: Profilo');
  });

  it('goes away when everything is done', () => {
    assert.equal(onboardingView(onboardingSteps(state()), false), null);
  });
});
