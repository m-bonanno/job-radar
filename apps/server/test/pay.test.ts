import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { belowMinimum, netYearly, normalizeLevel, parsePay, payView, writtenNetMonthly } from '../../../shared/pay.ts';
import type { JobFacts } from '../../../shared/types.ts';

// The minimums of that day: from February 2027 «Commercio» has others
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-01T12:00:00Z') });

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

  it('reads cents after a dot, both ends of «20-25k», and not «14 mensilità» or «40 ore» as pay', () => {
    const read = (text: string) => {
      const p = parsePay(text);
      return p && [Math.round(p.min * 100) / 100, Math.round(p.max * 100) / 100, p.period];
    };
    for (const [text, expected] of [
      ['9.28 - 10.45 €/ora', [9.28, 10.45, 'hour']], ['9.5 €/ora', [9.5, 9.5, 'hour']], ['1300.00 €', [1300, 1300, 'month']],
      ['RAL 20-25k', [20_000, 25_000, 'year']], ['30-35 mila euro', [30_000, 35_000, 'year']], ['25mila euro', [25_000, 25_000, 'year']],
      ['1.300 € x 14 mensilità', [1300, 1300, 'month']], ['RAL 22.000-26.000 €, 14 mensilità', [22_000, 26_000, 'year']],
      ['1.200 € netti al mese per 40 ore settimanali', [1200, 1200, 'month']], ['20 ore/settimana, 700 € al mese', [700, 700, 'month']],
      ['400 €/settimana', [400, 400, 'week']], ['1.400 €/mese, settimana corta', [1400, 1400, 'month']],
      ['700 € al mese, 4 ore al giorno', [700, 700, 'month']], ['€ 10 h', [10, 10, 'hour']], ['25.000 - 30k', [25_000, 30_000, 'year']],
      ['1.500 € negozio in franchising', [1500, 1500, 'month']],
      // Low, but a pay all the same: the card warns of it
      ['3,50 €/ora', [3.5, 3.5, 'hour']], ['150 € al mese', [150, 150, 'month']],
      // Another currency, and figures no pay has: nothing, rather than a wrong pay
      ['60000 - 70000 CHF/anno', null], ['8 - 1500 € al mese', null],
    ] as const) assert.deepEqual(read(text), expected, text);
  });

  it('returns null without numbers', () => {
    assert.equal(parsePay('da definire'), null);
    assert.equal(parsePay(null), null);
  });
});

describe('payView', () => {
  it('shows a yearly figure as RAL', () => {
    const v = payView({ salary: '26.782 € - 35.000 €', facts: null, roles: [] });
    assert.equal(v?.label, "26.782–35.000 € lordi l'anno", 'as the posting writes it');
    assert.equal(v?.estimated, false);
    assert.deepEqual(v?.ral, [26782, 35000]);
  });

  it('works out a yearly range from a gross monthly one (14 payments under CCNL Commercio)', () => {
    const v = payView({ salary: null, facts: facts({ pay: { min: 1450, max: 2300, period: 'month', net: false }, ccnl: 'Commercio' }), roles: [] });
    assert.equal(v?.label, '1.450–2.300 €/mese lordi');
    assert.deepEqual(v?.ral, [1450 * 14, 2300 * 14]);
    assert.match(v!.detail, /Su un anno, con 14 mensilità: circa 20\.300–32\.200 € lordi\.$/);
  });

  it('shows a weekly pay as the posting writes it, with the year it comes to', () => {
    const v = payView({ salary: '400 € lordi a settimana', facts: null, roles: ['Commesso/a'] });
    assert.deepEqual([v?.label, v?.ral], ['400 €/settimana lordi', [20_800, 20_800]]);
    assert.match(v!.detail, /^Indicato nell'annuncio: 400 € lordi a settimana\. Su un anno, con 52 settimane: circa 20\.800 € lordi\.$/);
    assert.equal(v?.belowMinimum, undefined);
    assert.match(belowMinimum({ salary: '250 € lordi a settimana', facts: null, roles: ['Commesso/a'] }) ?? '', /offre 250 € lordi a settimana, ma il minimo .* a settimana a tempo pieno/);
    // 1.733 a month, 20.800 a year
    assert.equal(writtenNetMonthly({ salary: '400 € netti a settimana', facts: null, roles: [] }), 1733);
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

  it('gives no month and no year for a part-time without its hours, unless the posting writes them', () => {
    const view = (salary: string | null, weeklyHours: number | null = null) =>
      payView({ salary, partTime: true, facts: facts({ weeklyHours }), roles: ['Commesso/a'] })!;
    for (const salary of [null, '9 €/ora', '70 €/giorno']) {
      assert.deepEqual([view(salary).netMonthly, view(salary).ral], [null, null], String(salary));
      assert.doesNotMatch(view(salary).detail, /40 ore/);
      assert.ok(view(salary, 20).netMonthly![0] < 1000, `${salary}, 20 hours`);
    }
    for (const salary of ['800 €/mese', '12.000 €/anno']) assert.ok(view(salary).netMonthly, salary);
  });

  it("doesn't estimate without a known level, or under a contract without a table", () => {
    assert.equal(payView({ salary: null, facts: facts({ ccnl: 'Metalmeccanico' }), roles: ['Segretario/a'] }), null);
    assert.equal(payView({ salary: null, facts: facts({ ccnl: 'Chimico farmaceutico' }), roles: ['Segretario/a'] }), null);
    assert.equal(payView({ salary: null, facts: null, roles: ['Operaio/a'] }), null);
  });

  it('takes words that name no contract as no name at all (#319)', () => {
    const estimate = (ccnl: string | null) => payView({ salary: null, facts: facts({ ccnl }), roles: ['Segretario/a'] });
    assert.match(estimate(null)!.detail, /CCNL\) Commercio .*tipico per segretario\/a/);
    for (const ccnl of ['non specificato', 'CCNL di categoria']) assert.deepEqual(estimate(ccnl), estimate(null), ccnl);
    assert.equal(estimate('CCNL AGIDAE'), null);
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

describe('belowMinimum (#266)', () => {
  const job = (salary: string | null, f: Partial<JobFacts> = {}, roles: string[] = []) => ({ salary, facts: facts(f), roles });

  it('flags a gross monthly pay under the stated CCNL level, saying the minimum and where it comes from', () => {
    const why = belowMinimum(job('1.000 € lordi al mese', { ccnl: 'CCNL Commercio', level: '4' }));
    assert.match(why ?? '', /^Paga sotto il minimo del contratto: l'annuncio offre 1\.000 € lordi al mese, ma il minimo del CCNL Commercio, 4° livello, è /);
    assert.match(why ?? '', /a tempo pieno \(tabelle da .+\)\. Il CCNL è il contratto nazionale/);
    assert.equal(payView(job('1.000 € lordi al mese', { ccnl: 'CCNL Commercio', level: '4' }))?.belowMinimum, why);
  });

  it('takes the lowest level when the posting names none, so a doubt never flags', () => {
    // 1.500 gross is under the 4th level but over the lowest one (the 7th) of Commercio
    assert.equal(belowMinimum(job('1.500 € lordi al mese', { ccnl: 'Commercio' })), undefined);
    assert.match(belowMinimum(job('1.000 € lordi al mese', { ccnl: 'Commercio' })) ?? '', /7° livello, il più basso/);
  });

  it('without a named CCNL, uses the one usual for the role and says it is probable', () => {
    const why = belowMinimum(job('6 €/ora', {}, ['Cameriere/a']));
    assert.match(why ?? '', /^Probabilmente paga sotto il minimo del contratto: l'annuncio offre 6 € all'ora, ma il minimo del CCNL Pubblici esercizi \(quello usato di solito per cameriere\/a\)/);
    // A role with no usual contract: nothing to compare with
    assert.equal(belowMinimum(job('6 €/ora', {}, ['Sviluppatore/trice'])), undefined);
  });

  it('flags a figure that may be net only when it is under even the take-home of the minimum', () => {
    // About 1.300 net is above the take-home of Commercio's lowest level, below its gross
    assert.equal(belowMinimum(job('1.300 € al mese', { ccnl: 'Commercio' })), undefined);
    assert.notEqual(belowMinimum(job('1.300 € lordi al mese', { ccnl: 'Commercio' })), undefined);
    assert.notEqual(belowMinimum(job('800 € al mese', { ccnl: 'Commercio' })), undefined);
  });

  it('scales the minimum to the weekly hours, and says nothing for a part-time without them', () => {
    assert.equal(belowMinimum(job('800 € lordi al mese', { ccnl: 'Commercio', weeklyHours: 20 })), undefined);
    assert.match(belowMinimum(job('500 € lordi al mese', { ccnl: 'Commercio', weeklyHours: 20 })) ?? '', /per 20 ore a settimana/);
    assert.equal(belowMinimum({ ...job('500 € lordi al mese', { ccnl: 'Commercio' }), partTime: true }), undefined);
  });

  it('uses the agreement usual for the role when the words name none (#319)', () => {
    for (const ccnl of [null, 'non specificato', 'CCNL di categoria']) {
      assert.match(belowMinimum(job('800 € lordi al mese', { ccnl }, ['Segretario/a'])) ?? '', /^Probabilmente .*Commercio \(quello usato di solito per segretario\/a\)/, String(ccnl));
    }
  });

  it('leaves out traineeships, apprenticeships, self-employment, unknown agreements and rounding', () => {
    for (const contract of ['stage', 'apprendistato', 'partita-iva', 'collaborazione'] as const) {
      assert.equal(belowMinimum(job('500 € al mese', { ccnl: 'Commercio', contract })), undefined, contract);
    }
    for (const ccnl of ['CCNL Chimico', 'CCNL AGIDAE']) assert.equal(belowMinimum(job('500 € al mese', { ccnl }, ['Segretario/a'])), undefined, ccnl);
    // A small firms' agreement isn't the big industry's: it has a minimum of its own
    assert.match(belowMinimum(job('1.500 € lordi al mese', { ccnl: 'Metalmeccanico industria' }, [])) ?? '', /1\.785 €/);
    for (const ccnl of ['Metalmeccanica Artigianato', 'Metalmeccanica Piccola Industria', 'Metalmeccanica Confapi', 'Metalmeccanici PMI', 'Pulizie artigianato']) {
      assert.equal(belowMinimum(job('500 € lordi al mese', { ccnl }, [])), undefined, ccnl);
    }
    assert.equal(belowMinimum(job(null, { ccnl: 'Commercio' })), undefined);
    // 1.400 against the lowest level's 1.420: within the margin
    assert.equal(belowMinimum(job('1.400 € lordi al mese', { ccnl: 'Commercio', level: '7' })), undefined);
  });
});

describe('writtenNetMonthly (#266)', () => {
  it('reads a net figure as it is, a monthly one per month, a yearly one per payment', () => {
    assert.equal(writtenNetMonthly({ salary: '1.200 - 1.400 € netti al mese', facts: null, roles: [] }), 1400);
    assert.equal(writtenNetMonthly({ salary: '1.300 €', facts: null, roles: [] }), 1300);
  });

  it('turns a gross figure into its take-home, and has nothing without a written pay', () => {
    const net = writtenNetMonthly({ salary: 'RAL 26.000', facts: null, roles: [] });
    assert.equal(net, Math.round(netYearly(26_000) / 13));
    assert.equal(writtenNetMonthly({ salary: null, facts: null, roles: ['Segretario/a'] }), null);
  });

  it('works out an hourly pay over the weekly hours', () => {
    assert.equal(writtenNetMonthly({ salary: '10 € netti all\'ora', facts: facts({ weeklyHours: 20 }), roles: [] }), Math.round(10 * 20 * 52 / 12));
  });
});
