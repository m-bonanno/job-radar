import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { netYearly, normalizeLevel, parsePay, payView } from '../../../shared/pay.ts';
import type { JobFacts } from '../../../shared/types.ts';

const facts = (f: Partial<JobFacts>): JobFacts => ({
  pay: null, ccnl: null, level: null, contract: null, weeklyHours: null, workMode: null, experienceYears: null, benefits: [], ...f,
});

describe('parsePay', () => {
  it('reads the salary formats seen on Jooble', () => {
    assert.deepEqual(parsePay('1.200 - 1.600 €/mese'), { min: 1200, max: 1600, period: 'month', net: null });
    assert.deepEqual(parsePay('60 €/giorno'), { min: 60, max: 60, period: 'day', net: null });
    assert.deepEqual(parsePay('12 €/ora'), { min: 12, max: 12, period: 'hour', net: null });
    assert.deepEqual(parsePay('26.782 € - 35.000 €'), { min: 26782, max: 35000, period: 'year', net: null });
  });

  it('understands k, decimals, net and gross', () => {
    assert.deepEqual(parsePay('RAL 25k'), { min: 25000, max: 25000, period: 'year', net: false });
    assert.deepEqual(parsePay('€ 9,50 lordi orari'), { min: 9.5, max: 9.5, period: 'hour', net: false });
    assert.equal(parsePay('1.500 € netti al mese')?.net, true);
  });

  it('guesses the period from the size when no unit is written', () => {
    assert.equal(parsePay('30.000 €')?.period, 'year');
    assert.equal(parsePay('1.300 €')?.period, 'month');
  });

  it('returns null without numbers', () => {
    assert.equal(parsePay('da definire'), null);
    assert.equal(parsePay(null), null);
  });
});

describe('payView', () => {
  it('shows a yearly figure as RAL', () => {
    const v = payView({ salary: '26.782 € - 35.000 €', facts: null, roles: [] });
    assert.equal(v?.label, "27.000–35.000 € lordi l'anno");
    assert.equal(v?.estimated, false);
    assert.deepEqual(v?.ral, [26782, 35000]);
  });

  it('works out a yearly range from a gross monthly one (14 payments under CCNL Commercio)', () => {
    const v = payView({ salary: null, facts: facts({ pay: { min: 1450, max: 2300, period: 'month', net: false }, ccnl: 'Commercio' }), roles: [] });
    assert.equal(v?.label, '1.450–2.300 €/mese lordi');
    assert.deepEqual(v?.ral, [1450 * 14, 2300 * 14]);
  });

  it('has no yearly figure for net pay', () => {
    assert.equal(payView({ salary: '1.500 € netti al mese', facts: null, roles: [] })?.ral, null);
  });

  it('estimates from the usual CCNL level of the role', () => {
    const v = payView({ salary: null, facts: null, roles: ['Segretario/a'] });
    assert.equal(v?.estimated, true);
    assert.equal(v?.label, "circa 25.000 € lordi l'anno");
  });

  it('scales the estimate to the weekly hours, and says "tempo pieno" when they are unknown', () => {
    const part = payView({ salary: null, facts: facts({ ccnl: 'CCNL Commercio', level: 4, weeklyHours: 20 }), roles: [] });
    const full = payView({ salary: null, facts: facts({ ccnl: 'CCNL Commercio', level: 4 }), roles: [] });
    assert.equal(part!.ral![0] * 2, full!.ral![0]);
    assert.match(payView({ salary: null, partTime: true, facts: null, roles: ['Commesso/a'] })!.label, /tempo pieno/);
  });

  it("doesn't estimate without a known level, or under a contract without a table", () => {
    assert.equal(payView({ salary: null, facts: facts({ ccnl: 'Metalmeccanico' }), roles: ['Segretario/a'] }), null);
    assert.equal(payView({ salary: null, facts: facts({ ccnl: 'Chimico farmaceutico' }), roles: ['Segretario/a'] }), null);
    assert.equal(payView({ salary: null, facts: null, roles: ['Operaio/a'] }), null);
  });

  it('uses the CCNL and level named in the posting, with its number of payments', () => {
    const studi = payView({ salary: null, facts: facts({ ccnl: 'CCNL Studi Professionali', level: '3S' }), roles: [] });
    assert.deepEqual(studi?.ral, [Math.round(1742.2 * 14), Math.round(1742.2 * 14)]);
    assert.match(studi!.detail, /Studi professionali per il 3° super \(indicato nell'annuncio\)/);
    const metal = payView({ salary: null, facts: facts({ ccnl: 'Metalmeccanico industria', level: 'D1' }), roles: [] });
    assert.equal(metal?.ral?.[0], Math.round(1784.94 * 13));
  });

  it('estimates restaurant and cleaning roles under their usual contracts', () => {
    assert.match(payView({ salary: null, facts: null, roles: ['Cameriere/a'] })!.detail, /Pubblici esercizi per il 5° livello/);
    assert.match(payView({ salary: null, facts: null, roles: ['Addetto/a pulizie'] })!.detail, /Multiservizi per il 2° livello/);
  });
});

describe('normalizeLevel', () => {
  it('reads the ways a level is written', () => {
    assert.equal(normalizeLevel('4° livello'), '4');
    assert.equal(normalizeLevel('3 super'), '3S');
    assert.equal(normalizeLevel('6S'), '6S');
    assert.equal(normalizeLevel('d1'), 'D1');
    assert.equal(normalizeLevel('Quadro'), 'Q');
    assert.equal(normalizeLevel(4), '4');
    assert.equal(normalizeLevel(0), 'Q');
    assert.equal(normalizeLevel('apprendista'), null);
  });
});

describe('netYearly (2026 rules)', () => {
  // Worked by hand: RAL 25,434 -> INPS 2,337, income 23,097; IRPEF 5,312 - deduction 2,359 - extra 1,000
  // = 1,953; surcharges 462; net 20,682
  it('matches a hand calculation in the 23% bracket with the extra deduction', () => {
    assert.ok(Math.abs(netYearly(25_434) - 20_682) < 5);
  });
  it('adds the exempt sum and the trattamento integrativo on low incomes', () => {
    // income 13,622: exempt 5.3% = 722, integrativo 1,200 -> net above the taxable income
    assert.ok(netYearly(15_000) > 15_000 - 15_000 * 0.0919);
  });
  it('grows with the gross, and apprentices keep more (lower INPS)', () => {
    assert.ok(netYearly(30_000) > netYearly(28_000));
    assert.ok(netYearly(25_000, true) > netYearly(25_000));
  });
});

describe('payView net estimate', () => {
  it('gives a monthly net for an estimated RAL, over the CCNL payments', () => {
    const v = payView({ salary: null, facts: null, roles: ['Segretario/a'] });
    assert.deepEqual(v?.netMonthly, [1480, 1480]);
    assert.match(v!.netDetail!, /14 mensilità/);
  });
  it('has no net estimate when the posting already says net', () => {
    assert.equal(payView({ salary: '1.500 € netti al mese', facts: null, roles: [] })?.netMonthly, null);
  });
  it('warns when a monthly figure may be net already', () => {
    assert.match(payView({ salary: '1.200 - 1.600 €/mese', facts: null, roles: [] })!.netDetail!, /se le cifre dell'annuncio sono lorde/);
  });
});
