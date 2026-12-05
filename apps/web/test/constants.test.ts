import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { rescoreText, skippedText } from '../src/lib/constants.ts';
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

describe('after «Rivaluta» in Profilo', () => {
  it('says how many postings the AI judges again, without queue jargon', () => {
    assert.equal(rescoreText(12), "L'AI rivaluta 12 annunci: i nuovi punteggi compaiono man mano.");
    assert.equal(rescoreText(1), "L'AI rivaluta 1 annuncio: i nuovi punteggi compaiono man mano.");
    assert.equal(rescoreText(0), 'Nessun annuncio da rivalutare.');
  });
});
