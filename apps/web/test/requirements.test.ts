import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hasAfter, missingOnCard, requirementRows } from '../src/lib/requirements.ts';
import type { Asked } from '../../../shared/types.ts';

// «Cosa hai» against what a posting asks (#265, lib/requirements.ts): the rows of «Requisiti» and the card's warning

const asked: Asked[] = [
  { id: 'patente-b', plus: false }, { id: 'haccp', plus: true }, { id: 'weekend', plus: false }, { id: 'patente-c', plus: false },
];

describe('cosa hai', () => {
  it('ticking and unticking: nothing ticked is «not said», not «has nothing»', () => {
    assert.deepEqual(hasAfter(undefined, 'haccp', true), ['haccp']);
    assert.deepEqual(hasAfter(['haccp'], 'haccp', true), ['haccp']);
    assert.equal(hasAfter(['haccp'], 'haccp', false), undefined);
  });

  it('never filled in: the rows only say what is asked, and the card warns of nothing', () => {
    const rows = requirementRows(asked, { shiftsOk: false });
    assert.ok(rows.every((r) => r.state === 'unknown'));
    assert.equal(rows[1]!.text, 'Attestato HACCP (è un di più)');
    assert.equal(missingOnCard(asked, { shiftsOk: false }), null);
  });

  it('a higher licence covers the lower one; weekends follow «Turni e weekend», never «missing»', () => {
    const rows = requirementRows(asked, { has: ['patente-ce'], shiftsOk: false });
    assert.deepEqual(rows.map((r) => r.state), ['have', 'missing', 'unknown', 'have']);
    assert.equal(rows[0]!.text, "Patente B: ce l'hai");
    assert.equal(rows[2]!.text, 'Lavoro nel weekend');
    assert.equal(requirementRows(asked, { shiftsOk: true })[2]!.text, 'Lavoro nel weekend: ti va bene');
  });

  it('the card warns of the hard must first, never of what is only welcome', () => {
    const night: Asked[] = [...asked, { id: 'notte', plus: false }];
    assert.equal(missingOnCard(night, { has: ['patente-b'], shiftsOk: false })?.short, "Patente C: non ce l'hai");
    assert.equal(missingOnCard(night, { has: ['patente-ce'], shiftsOk: false })?.short, "Lavoro di notte: non l'hai spuntato");
    assert.equal(missingOnCard(night, { has: ['patente-ce', 'notte'], shiftsOk: false }), null);
    assert.equal(missingOnCard([{ id: 'cqc', plus: false }], { has: ['haccp'], shiftsOk: false })?.short, "CQC: non ce l'hai");
  });
});
