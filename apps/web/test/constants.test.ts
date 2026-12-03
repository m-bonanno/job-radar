import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { skippedText } from '../src/lib/constants.ts';
import type { PollSkip } from '../../../shared/types.ts';

// The line after «Salvato.» or a manual search for the sources it skipped (lib/constants.ts)

describe('sources skipped by a search', () => {
  it('names each source with its reason, one sentence each', () => {
    const skipped: PollSkip[] = [
      { id: 'linkedin', reason: 'in pausa fino alle 15:30' },
      { id: 'jooble', reason: 'manca la chiave' },
    ];
    assert.equal(skippedText(skipped), 'LinkedIn: in pausa fino alle 15:30. Jooble: manca la chiave.');
  });

  it('says nothing when none was skipped', () => {
    assert.equal(skippedText([]), '');
    assert.equal(skippedText(), '');
  });
});
