import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { birthYearHint, cvHint, cvWhere, letterHint, notesHint, tasteHint } from '../src/lib/privacyHints.ts';
import { firstSteps } from '../src/lib/firstSteps.ts';
import type { CloudChoice } from '../src/lib/privacyHints.ts';

// What the hints promise about where the CV, the notes, the ratings and the letters go follows the profile's AI
// (#168): this computer's, Claude's or DeepSeek's on the internet, or nothing promised while not known

const hints = [cvHint, birthYearHint, notesHint, tasteHint, letterHint];

describe('the privacy hints', () => {
  it('say «su questo computer» for the AI on this computer', () => {
    for (const hint of hints) assert.match(hint(false), /su questo computer|sul tuo computer/, hint.name);
    assert.equal(cvWhere(false), 'Resta solo su questo computer.');
  });

  it('name the AI on the internet a profile chose, and never say the CV stays here', () => {
    for (const hint of hints) {
      assert.match(hint('anthropic'), /Claude/, hint.name);
      assert.match(hint('deepseek'), /DeepSeek/, hint.name);
      assert.doesNotMatch(hint('deepseek'), /Claude|Anthropic/, hint.name);
      for (const p of ['anthropic', 'deepseek'] as const) {
        assert.doesNotMatch(hint(p), /Resta (solo )?su questo computer|sul tuo computer/, hint.name);
      }
    }
    assert.match(cvHint('anthropic'), /Il file resta su questo computer/);
    assert.match(cvHint('deepseek'), /DeepSeek \(l'AI di un'azienda cinese, su internet\)/);
    // The CV goes as it is written, and most have the date of birth: no promise that the year stays here
    assert.match(birthYearHint('deepseek'), /A DeepSeek va solo una fascia d'età, non l'anno, a meno che sia scritto nel CV\.$/);
  });

  it('promise nothing about where while the choice is not known yet', () => {
    for (const hint of hints) assert.doesNotMatch(hint(undefined), /computer|Claude|internet/, hint.name);
    assert.equal(cvWhere(undefined), '');
  });

  it('say what the stars can do: a posting under 50 is folded away, one under the alerts\' minimum is not sent', () => {
    for (const cloud of [false, 'anthropic', undefined] as const) {
      assert.match(tasteHint(cloud), /può finire tra i «meno adatti» e non arrivare su Telegram\./);
    }
  });

  it('in the guide: the CV step says where the CV goes, and a profile on the internet has nothing to download', () => {
    const cv = (cloud?: CloudChoice) => firstSteps(true, cloud).find((s) => s.id === 'cv')!.intro;
    assert.match(cv(false), /PDF\)\. Resta solo su questo computer\.$/);
    assert.match(cv('anthropic'), /A leggerlo è Claude/);
    assert.match(cv('deepseek'), /A leggerlo è DeepSeek/);
    assert.match(cv(undefined), /PDF\)\.$/);
    assert.deepEqual(firstSteps(true, 'anthropic').map((s) => s.id), ['cv', 'source', 'home', 'telegram', 'done']);
    assert.deepEqual(firstSteps(true, 'deepseek').map((s) => s.id), ['cv', 'source', 'home', 'telegram', 'done']);
    assert.deepEqual(firstSteps(true, false).map((s) => s.id), ['cv', 'model', 'source', 'home', 'telegram', 'done']);
  });
});
