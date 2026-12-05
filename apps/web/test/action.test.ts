import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fadesAfter } from '../src/hooks/useAction.ts';

// The message under a button (useAction): a good result may fade, an error stays to be read (#164)

describe('how long an action\'s message stays', () => {
  it('a good result goes after the time asked, an error stays until the next try', () => {
    assert.equal(fadesAfter({ ok: true, text: 'Salvato.' }, 4000), 4000);
    assert.equal(fadesAfter({ ok: true, text: 'Salvato.' }), undefined);
    assert.equal(fadesAfter({ ok: false, text: 'CV salvato, ma non contiene testo leggibile.' }, 4000), undefined);
    assert.equal(fadesAfter(undefined, 4000), undefined);
  });
});
