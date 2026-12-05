import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { neutralForm, pairForms, relatedGroups, SEARCH_GROUPS, titleSuggestions } from '../../../shared/suggestions.ts';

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

describe('pairForms', () => {
  it('shows the two forms of a job name as one neutral chip that adds both', () => {
    assert.deepEqual(pairForms(['cassiera', 'cassiere', 'banconista']), [
      { label: 'cassiere/a', words: ['cassiera', 'cassiere'] },
      { label: 'banconista', words: ['banconista'] },
    ]);
    assert.equal(neutralForm('impiegata amministrativa', 'impiegato amministrativo'), 'impiegato/a amministrativo/a');
    assert.equal(neutralForm('operatrice socio sanitaria', 'operatore socio sanitario'), 'operatore/trice socio sanitario/a');
    assert.equal(neutralForm('cameriera ai piani', 'cameriere ai piani'), 'cameriere/a ai piani');
    assert.equal(neutralForm('segretario', 'segretaria'), 'segretario/a');
  });

  it('leaves words that only look alike apart', () => {
    assert.equal(neutralForm('addetta vendite', 'addetto cassa'), null);
    assert.equal(neutralForm('receptionist', 'receptionist hotel'), null);
    assert.equal(neutralForm('back office', 'front office'), null);
    assert.deepEqual(pairForms(['colf', 'governante']).map((c) => c.label), ['colf', 'governante']);
  });

  it('pairs the curated groups', () => {
    const vendita = SEARCH_GROUPS.find((g) => g.area === 'Vendita')!;
    assert.deepEqual(pairForms(vendita.words).map((c) => c.label), [
      'commesso/a', 'addetto/a vendite', 'sales assistant', 'cassiere/a', 'addetto/a cassa', 'banconista', 'scaffalista',
      'addetto/a reparto',
    ]);
    assert.deepEqual(pairForms(SEARCH_GROUPS[0]!.words).slice(0, 3).map((c) => c.label),
      ['segretario/a', 'addetto/a segreteria', 'impiegato/a amministrativo/a']);
  });
});
