import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { relatedGroups, titleSuggestions } from '../../../shared/suggestions.ts';

const related = (q: string[]) => relatedGroups(q).filter((g) => g.related).map((g) => g.group.area);

describe('relatedGroups', () => {
  it('suggests the areas sharing words with the searches already there', () => {
    assert.deepEqual(related(['Backend Engineer', 'Software Developer']), ['Informatica']);
    assert.deepEqual(related(['commessa', 'addetta vendite', 'cassiera']), ['Vendita']);
  });
  it('ignores generic words like "addetta"', () => {
    assert.ok(!related(['addetta pulizie']).includes('Vendita'));
  });
  it('offers the most common areas to an empty list', () => {
    assert.equal(related([]).length, 2);
  });
});

describe('titleSuggestions', () => {
  it('keeps short recurring titles without (m/f), seniority or a trailing place', () => {
    assert.deepEqual(
      titleSuggestions(['Full Stack Developer (m/f)', 'Full Stack Developer', 'Senior Backend Developer | Milano', 'Responsabile ufficio acquisti e logistica di stabilimento']),
      ['full stack developer', 'backend developer'],
    );
  });
});
