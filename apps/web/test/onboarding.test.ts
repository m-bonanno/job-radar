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
      'model:settings#modello', 'source:settings#fonti', 'cv:profile#curriculum', 'home:profile#dove', 'telegram:settings#telegram',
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

  it('goes away when everything is done', () => {
    assert.equal(onboardingView(onboardingSteps(state()), false), null);
  });
});
