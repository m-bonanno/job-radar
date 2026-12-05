import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { birthYearHint, cvHint, cvWhere, letterHint, notesHint, tasteHint } from '../src/lib/privacyHints.ts';
import { firstSteps } from '../src/lib/firstSteps.ts';

// What the hints promise about where the CV, the notes, the ratings and the letters go follows the profile's AI
// (#168): this computer's, Claude on the internet, or nothing promised while not known

const hints = [cvHint, birthYearHint, notesHint, tasteHint, letterHint];

describe('the privacy hints', () => {
  it('say «su questo computer» for the AI on this computer', () => {
    for (const hint of hints) assert.match(hint(false), /su questo computer|sul tuo computer/, hint.name);
    assert.equal(cvWhere(false), 'Resta solo su questo computer.');
  });

  it('name Claude on the internet for a profile that chose it, and never say the CV stays here', () => {
    for (const hint of hints) {
      assert.match(hint(true), /Claude/, hint.name);
      assert.doesNotMatch(hint(true), /Resta (solo )?su questo computer|sul tuo computer/, hint.name);
    }
    assert.match(cvHint(true), /Il file resta su questo computer/);
    assert.match(birthYearHint(true), /solo una fascia d'età/);
  });

  it('promise nothing about where while the choice is not known yet', () => {
    for (const hint of hints) assert.doesNotMatch(hint(undefined), /computer|Claude|internet/, hint.name);
    assert.equal(cvWhere(undefined), '');
  });

  it('in the guide: the CV step says where the CV goes, and a profile on Claude has nothing to download', () => {
    const cv = (cloud?: boolean) => firstSteps(true, cloud).find((s) => s.id === 'cv')!.intro;
    assert.match(cv(false), /PDF\)\. Resta solo su questo computer\.$/);
    assert.match(cv(true), /A leggerlo è Claude/);
    assert.match(cv(undefined), /PDF\)\.$/);
    assert.deepEqual(firstSteps(true, true).map((s) => s.id), ['cv', 'home', 'telegram', 'done']);
    assert.deepEqual(firstSteps(true, false).map((s) => s.id), ['cv', 'model', 'home', 'telegram', 'done']);
  });
});
