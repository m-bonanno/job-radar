import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  atTodaysPrices, average, cleanCareer, groupOf, jobLength, jobWhen, keepIds, LAST_PRICES, monthOf, payLines, payNow, pricesAt,
  readDate, readJobs, readMonth, rises, summary, writeMonth,
} from '../../../shared/career.ts';
import { newId } from '../../../shared/cv.ts';
import { grossFromNet, netYearly } from '../../../shared/pay.ts';
import type { CvExperience, PayRow } from '../../../shared/types.ts';

// «La mia carriera» (#338): the dates of the CV and the figures of the page. Invented jobs and pay; today is December 2026.

const NOW = monthOf(2026, 12);
const job = (id: string, from: string, to: string, more: Partial<CvExperience> = {}): CvExperience =>
  ({ id, role: 'Commesso/a', employer: `Negozio ${id}`, place: 'Bergamo', from, to, points: [], ...more });
const pay = (id: string, jobId: string, from: string, gross: number, hours = 40): PayRow => ({ id, jobId, jobName: '', from, gross, net: null, hours });
const net = (id: string, jobId: string, from: string, monthly: number, payments = 13): PayRow =>
  ({ id, jobId, jobName: '', from, gross: null, net: { monthly, payments }, hours: 40 });
/** Everything the page works out from the jobs and their pay */
function career(experiences: CvExperience[], rows: PayRow[] = [], now = NOW) {
  const { jobs, unread } = readJobs(experiences, now);
  const lines = payLines(jobs, rows);
  return { jobs, unread, lines, rises: rises(jobs, lines), now: payNow(jobs, unread, lines, now), summary: summary(jobs, unread, lines, now) };
}
const round = (n: number | null | undefined, digits = 1) => (n == null ? n : Math.round(n * 10 ** (digits + 2)) / 10 ** digits);

describe('the dates people write in a CV', () => {
  it('reads years, months in words and in figures, Italian and English', () => {
    const read: [string, number, number | null][] = [
      ['2021', 2021, null], ['marzo 2021', 2021, 3], ['Mar. 2021', 2021, 3], ['sett 2019', 2019, 9], ['March 2021', 2021, 3], ['Sept 2021', 2021, 9],
      ['03/2021', 2021, 3], ['3-2021', 2021, 3], ['03.2021', 2021, 3], ['2021-03', 2021, 3], ['2021/3', 2021, 3], ['01/03/2021', 2021, 3],
      ['1.3.2021', 2021, 3], ['1 marzo 2021', 2021, 3], ['1° marzo 2021', 2021, 3], ['dal 2021', 2021, null], ['da marzo 2021', 2021, 3],
      ['fino a giugno 2023', 2023, 6], ['fino al 2023', 2023, null], ['to june 2023', 2023, 6], ['giu-2023', 2023, 6], [' Maggio  2020 ', 2020, 5],
      ['1950', 1950, null], ['2027', 2027, null],
    ];
    for (const [text, year, month] of read) assert.deepEqual(readDate(text, NOW), { year, month }, text);
  });

  it('reads what is still going on', () => {
    for (const text of ['oggi', 'Ad oggi', 'a oggi', 'fino ad oggi', 'In corso', 'attuale', 'attualmente', 'presente', 'tuttora', 'Present', 'current', 'today']) {
      assert.equal(readDate(text, NOW), 'now', text);
    }
  });

  it('refuses what isn\'t a date rather than guessing', () => {
    for (const text of ['estate 2019', '2019-2021', '21', '13/2020', '0/2020', 'maggio', '', 'ma 2021', '32/01/2020', '1949', '2028', 'circa 2019', 'marzo 21']) {
      assert.equal(readDate(text, NOW), null, text);
    }
  });
});

describe('the jobs of the CV', () => {
  it('counts the last month whole and touches where one ends and the next begins', () => {
    const { jobs } = career([job('b', 'aprile 2021', 'oggi'), job('a', 'marzo 2019', 'marzo 2021')]);
    assert.deepEqual(jobs.map((j) => [j.id, writeMonth(j.start), writeMonth(j.end)]), [['a', '2019-03', '2021-04'], ['b', '2021-04', '2027-01']]);
    assert.deepEqual(jobs.map(jobLength), ['2 anni e 1 mese', '5 anni e 9 mesi']);
    assert.deepEqual(jobs.map(jobWhen), ['da marzo 2019 a marzo 2021', 'da aprile 2021 a oggi']);
  });

  it('counts a year alone from its middle, so two in a row touch without overlapping', () => {
    const { jobs, summary: { months, about } } = career([job('a', '2019', '2021'), job('b', '2021', '2023')]);
    assert.equal(jobs[0]!.end, jobs[1]!.start);
    assert.deepEqual([months, about], [48, true]);
    assert.deepEqual(jobs.map(jobLength), ['circa 2 anni', 'circa 2 anni']);
    assert.equal(jobWhen(jobs[0]!), 'dal 2019 al 2021');
  });

  it('writes a job of one year alone without a length, and counts a month for it', () => {
    const { jobs, summary: { months } } = career([job('a', '2021', '2021')]);
    assert.deepEqual([jobWhen(jobs[0]!), jobLength(jobs[0]!), months], ['nel 2021', null, 1]);
  });

  it('asks which date comes first of the years alone when one has no month', () => {
    const { jobs, unread } = career([job('a', 'settembre 2021', '2021'), job('b', '2022', 'marzo 2022')]);
    assert.deepEqual(unread, []);
    assert.deepEqual(jobs.map((j) => [writeMonth(j.start), j.end - j.start]), [['2021-09', 1], ['2022-03', 1]]);
  });

  it('starts from today a job of this year, when its middle isn\'t here yet', () => {
    const { jobs } = career([job('a', '2026', 'oggi')], [], monthOf(2026, 3));
    assert.deepEqual([writeMonth(jobs[0]!.start), jobs[0]!.end - jobs[0]!.start], ['2026-03', 1]);
  });

  it('keeps apart the jobs it can\'t read, each with what to correct', () => {
    const { jobs, unread } = career([
      job('a', '', '2020'), job('b', 'estate 2019', '2020'), job('c', '2019', ''), job('d', '2019', 'mah'), job('e', '2021', '2019'),
      job('f', 'marzo 2021', 'febbraio 2021'), job('g', '2027', 'oggi'), job('h', '2020', 'giugno 2027'), job('i', 'oggi', 'oggi'),
    ]);
    assert.deepEqual(jobs, []);
    assert.deepEqual(unread.map((j) => j.maybeNow), [false, false, true, true, false, false, true, true, true]);
    assert.match(unread[2]!.why, /scrivi «oggi»/);
    assert.match(unread[1]!.why, /«estate 2019»/);
    assert.ok(unread.every((j) => j.why.endsWith('.')));
  });
});

describe('gross from net', () => {
  it('turns back into the same net within a euro, or to the nearest side of a jump', () => {
    for (const payments of [12, 13, 14]) {
      for (let monthly = 400; monthly < 6000; monthly += 37) {
        const off = Math.abs(netYearly(grossFromNet(monthly * payments)) / payments - monthly);
        // The net jumps by about 1,200 € a year near 9,000 of gross, and by a few near 20,000 and others
        const yearly = monthly * payments;
        const jump = yearly > 8700 && yearly < 10_000 ? 601 / payments : yearly > 18_550 && yearly < 18_700 ? 30 / payments : 1;
        assert.ok(off <= jump, `${monthly} × ${payments}: off by ${off}`);
      }
    }
    assert.equal(grossFromNet(1450 * 13) % 10, 0);
  });
});

describe('prices', () => {
  it('goes from January 1996 to the last month there is, which stands for the ones after', () => {
    assert.equal(pricesAt(monthOf(1995, 12)), null);
    assert.equal(pricesAt(monthOf(1996, 1)), 67.5);
    assert.equal(writeMonth(LAST_PRICES), '2026-11');
    assert.equal(pricesAt(NOW), pricesAt(LAST_PRICES));
    assert.equal(atTodaysPrices(20_000, monthOf(1990, 1)), null);
    assert.equal(Math.round(atTodaysPrices(20_000, monthOf(2015, 1))!), Math.round(20_000 * 131.6 / pricesAt(monthOf(2015, 1))!));
  });
});

describe('the pay over time', () => {
  it('lasts until the next one of its job, or the job\'s end', () => {
    const { lines } = career([job('a', 'marzo 2015', 'giugno 2018'), job('b', 'settembre 2018', 'oggi')], [
      pay('2', 'a', '2017-01', 21_000), pay('1', 'a', '2015-03', 20_000), pay('3', 'b', '2018-09', 22_000), pay('x', 'gone', '2019-01', 99_000),
    ]);
    assert.deepEqual(lines.map((l) => [l.row.id, writeMonth(l.start), writeMonth(l.end)]), [
      ['1', '2015-03', '2017-01'], ['2', '2017-01', '2018-07'], ['3', '2018-09', '2027-01'],
    ]);
  });

  it('keeps a pay out of its job\'s dates and says so, but not on a guess', () => {
    const outside = (from: string, to: string, at: string) => career([job('a', from, to)], [pay('1', 'a', at, 20_000)]).lines[0]!.outside;
    assert.equal(outside('marzo 2021', 'giugno 2023', '2021-02'), 'before');
    assert.equal(outside('marzo 2021', 'giugno 2023', '2023-07'), 'after');
    assert.equal(outside('marzo 2021', 'giugno 2023', '2023-06'), null);
    assert.equal(outside('2021', '2023', '2021-03'), null);
    assert.equal(outside('2021', '2023', '2023-11'), null);
    assert.equal(outside('2021', '2023', '2024-01'), 'after');
  });

  it('says how much each one rose or fell, and how prices moved', () => {
    const { rises: r } = career([job('a', '03/2019', 'oggi')], [pay('1', 'a', '2019-03', 20_500), pay('2', 'a', '2021-03', 22_000), pay('3', 'a', '2022-03', 21_000)]);
    assert.equal(r.has('1'), false);
    const up = r.get('2')!;
    assert.deepEqual([up.euros, round(up.percent), up.scaled], [1500, 7.3, false]);
    const prices = pricesAt(monthOf(2021, 3))! / pricesAt(monthOf(2019, 3))!;
    assert.equal(up.prices, prices - 1);
    assert.equal(up.real, 22_000 / 20_500 / prices - 1);
    assert.equal(r.get('3')!.euros, -1000);
  });

  it('compares on 40 hours: from part-time to full time at the same pay an hour nothing rose', () => {
    const { rises: r } = career([job('a', '2019', 'oggi')], [pay('1', 'a', '2019-09', 12_000, 24), pay('2', 'a', '2021-03', 20_000)]);
    assert.deepEqual([r.get('2')!.euros, r.get('2')!.percent, r.get('2')!.scaled], [0, 0, true]);
  });

  it('compares two pays of the same year too, and says nothing on prices before 1996', () => {
    const { rises: r } = career([job('a', '1994', 'oggi')], [pay('1', 'a', '1995-01', 10_000), pay('2', 'a', '2022-01', 20_000), pay('3', 'a', '2022-10', 21_000)]);
    assert.deepEqual([r.get('2')!.prices, r.get('2')!.real, r.get('2')!.percent], [null, null, 1]);
    assert.ok(r.get('3')!.prices! > 0.05);
  });

  it('compares a new job with the last pay of the one left, in the same month too', () => {
    const { rises: r } = career([job('a', '01/2019', '03/2021'), job('b', '03/2021', 'oggi')], [
      pay('1', 'a', '2019-01', 20_000), pay('2', 'a', '2020-01', 21_000), pay('3', 'b', '2021-03', 23_000),
    ]);
    assert.equal(r.get('3')!.euros, 2000);
    const years = career([job('a', '2019', '2021'), job('b', 'marzo 2021', 'oggi')], [pay('1', 'a', '2019-06', 20_000), pay('2', 'b', '2021-03', 23_000)]);
    assert.equal(years.rises.get('2')!.euros, 3000);
  });

  it('takes a second job for neither a rise nor a cut, and the first one goes on with its own pay', () => {
    const { rises: r } = career([job('a', '01/2019', 'oggi'), job('b', '01/2021', '06/2022')], [
      pay('1', 'a', '2019-01', 20_000), pay('2', 'b', '2021-01', 6000, 12), pay('3', 'a', '2022-01', 21_000),
    ]);
    assert.equal(r.has('2'), false);
    assert.equal(r.get('3')!.euros, 1000);
  });

  it('compares a pay with one begun before it, never after, and ends it with its job', () => {
    // «2023» for both: the old job's last raise came after the new job's first pay
    const { rises: r } = career([job('a', '2019', '2023'), job('b', '2023', 'oggi')], [
      pay('1', 'a', '2019-07', 20_000), pay('2', 'a', '2023-10', 22_000), pay('3', 'b', '2023-03', 24_000),
    ]);
    assert.equal(r.get('3')!.euros, 4000);
    assert.ok(r.get('3')!.prices! > 0);
    const { lines } = career([job('a', '01/2015', '06/2018')], [pay('1', 'a', '2015-01', 20_000), pay('2', 'a', '2026-01', 21_000)]);
    assert.deepEqual(lines.map((l) => [writeMonth(l.end), l.outside]), [['2018-07', null], ['2026-02', 'after']]);
  });

  it('says nothing against a job before that has no pay', () => {
    const { rises: r } = career([job('a', '2015', '2017'), job('b', '2018', '2020'), job('c', '2021', 'oggi')], [pay('1', 'a', '2016-01', 20_000), pay('2', 'c', '2021-09', 24_000)]);
    assert.equal(r.size, 0);
  });
});

describe('the pay of today', () => {
  it('is the one in force, of the job with most hours', () => {
    const { now } = career([job('a', '2019', 'oggi'), job('b', '2020', 'oggi'), job('c', '2021', 'oggi')], [
      pay('1', 'a', '2019-09', 12_000, 24), pay('2', 'a', '2022-01', 13_000, 24), pay('3', 'b', '2020-09', 6000, 12), pay('4', 'a', '2027-01', 99_000, 24),
    ]);
    assert.deepEqual([now?.line.row.id, now?.last], ['2', false]);
    assert.equal(career([job('a', '2019', '2020'), job('b', '2021', 'oggi')], [pay('1', 'a', '2019-09', 20_000)]).now, null);
  });

  it('is the last one for who isn\'t working now, unless today\'s job may be one it can\'t read', () => {
    const done = [job('a', '2015', '2018'), job('b', '01/2019', '06/2024')];
    const rows = [pay('1', 'a', '2016-01', 20_000), pay('2', 'b', '2019-01', 22_000), pay('3', 'b', '2023-01', 24_000)];
    const { now } = career(done, rows);
    assert.deepEqual([now?.line.row.id, now?.last], ['3', true]);
    for (const to of ['', 'mah', 'giugno 2027']) assert.equal(career([...done, job('c', '2024', to)], rows).now, null, to);
    assert.equal(career([...done, job('c', 'non so', 'oggi')], rows).now, null);
    assert.ok(career([...done, job('c', '', '2010')], rows).now);
    assert.equal(career(done).now, null);
    assert.equal(career([]).now, null);
  });

  it('is the one of the job with most hours when two ended in the same month', () => {
    const { now, rises: r, summary: s } = career([job('a', '01/2018', '06/2024'), job('b', '01/2022', '06/2024'), job('c', '09/2024', '12/2025')], [
      pay('1', 'a', '2018-01', 22_000), pay('2', 'a', '2021-01', 24_000), pay('3', 'b', '2022-01', 3000, 8), pay('4', 'c', '2024-09', 25_000),
    ]);
    assert.equal(r.get('4')!.euros, 1000);
    assert.equal(now?.line.row.id, '4');
    const two = career([job('a', '01/2018', '06/2024'), job('b', '01/2022', '06/2024')], [
      pay('1', 'a', '2018-01', 22_000), pay('2', 'a', '2021-01', 24_000), pay('3', 'b', '2022-01', 3000, 8),
    ]);
    assert.equal(two.now?.line.row.id, '2');
    assert.equal(round(two.summary.growth?.total), 9.1);
    assert.equal(s.growth?.now.line.row.id, '4');
  });
});

describe('the summary', () => {
  it('counts the months of two jobs at once only once, not those between jobs, and each company once', () => {
    const { summary: s } = career([
      job('a', '01/2015', '12/2016', { employer: 'Alfa Srl' }), job('b', '07/2016', '12/2017', { employer: 'Beta' }),
      job('c', '01/2019', '12/2019', { employer: 'ALFA S.r.l.' }), job('d', '02/2019', '03/2019', { employer: '' }),
    ]);
    assert.deepEqual([s.months, s.companies, s.about, s.growth], [48, 2, false, null]);
    assert.deepEqual(career([]).summary, { months: 0, companies: 0, about: false, growth: null });
  });

  it('takes the growth up to today, not to the last raise: prices went on rising', () => {
    const { growth: g } = career([job('a', '12/2016', 'oggi')], [pay('1', 'a', '2016-12', 20_000), pay('2', 'a', '2018-12', 24_000)]).summary;
    assert.deepEqual([round(g?.total), g?.to, g?.scaled, g?.estimated], [20, NOW, false, false]);
    assert.equal(round(g?.yearly, 3), round(1.2 ** (1 / 10) - 1, 3));
    const prices = pricesAt(NOW)! / pricesAt(monthOf(2016, 12))!;
    assert.equal(g?.real?.total, 1.2 / prices - 1);
    assert.ok(g!.real!.total < 0);
  });

  it('takes it up to the end of the last job for who isn\'t working now', () => {
    const { growth: g } = career([job('a', '12/2016', '06/2022')], [pay('1', 'a', '2016-12', 20_000), pay('2', 'a', '2018-12', 24_000, 30)]).summary;
    assert.deepEqual([writeMonth(g!.to), g!.now.last, g!.scaled, round(g!.total)], ['2022-06', true, true, 60]);
  });

  it('says no growth with one pay, in less than a year, nor beyond prices before 1996', () => {
    const growth = (from: string, rows: PayRow[]) => career([job('a', from, 'oggi')], rows).summary.growth;
    assert.equal(growth('2015', [pay('1', 'a', '2015-09', 20_000)]), null);
    assert.equal(growth('2026', [pay('1', 'a', '2026-01', 20_000), pay('2', 'a', '2026-06', 21_000)]), null);
    assert.equal(growth('1990', [pay('1', 'a', '1990-01', 9000), net('2', 'a', '2020-01', 1400)])?.real, null);
    assert.equal(growth('1990', [pay('1', 'a', '1990-01', 9000), net('2', 'a', '2020-01', 1400)])?.estimated, true);
  });
});

describe('the average', () => {
  it('is the published one, brought to today\'s prices', () => {
    assert.deepEqual(average('OC5', null, 2022), { published: 27_782, today: 32_015 });
    assert.equal(average('OC4', 'Y_LT30', 2022).published, 26_192);
  });

  it('proposes a group from the words of the role, and none when it isn\'t sure', () => {
    const groups: Record<string, string | null> = {
      'Commesso/a': 'OC5', 'Operatore socio sanitario (OSS)': 'OC5', 'Impiegato/a amministrativo/a': 'OC4', 'Receptionist': 'OC4',
      'Addetto/a alle pulizie': 'OC9', 'Elettricista': 'OC7', 'Mulettista': 'OC8', 'Infermiera': 'OC2', 'Medico di base': 'OC2',
      'Programmatrice': 'OC2', 'Geometra': 'OC3', 'Giardiniere': 'OC6', 'Direttrice generale': 'OC1',
      'Magazziniere/a': null, 'Contabile': null, 'Assistente studio medico': null, 'Ingegnere meccanico': null, 'Direttore di negozio': null,
      'Possessore di patente': null, '': null,
    };
    for (const [role, group] of Object.entries(groups)) assert.equal(groupOf(role), group, role);
  });
});

describe('what is saved', () => {
  it('keeps what fits and leaves out the rest', () => {
    const ok = { id: 'pay-abc', jobId: 'exp-1', jobName: ' Commesso/a – Alfa ', from: '2021-03', gross: 22_000, net: null, hours: 40 };
    const bad = [
      { ...ok, gross: 999 }, { ...ok, gross: 1_000_001 }, { ...ok, gross: null }, { ...ok, hours: 0 }, { ...ok, hours: 49 }, { ...ok, from: '2021-13' },
      { ...ok, from: '2021' }, { ...ok, from: '1900-01' }, { ...ok, jobId: '' }, { ...ok, net: { monthly: 1400, payments: 13 } },
      { ...ok, gross: null, net: { monthly: 99, payments: 13 } }, { ...ok, gross: null, net: { monthly: 1400, payments: 17 } }, { ...ok, gross: '22000' }, null, 'x',
    ];
    const read = cleanCareer({ pay: [ok, ...bad, { ...ok, gross: null, net: { monthly: 1400, payments: 13 }, extra: 1 }], group: 'OC5', age: 'Y_LT30', updatedAt: 'x', more: 1 });
    assert.deepEqual(read, {
      pay: [{ ...ok, jobName: 'Commesso/a – Alfa' }, { ...ok, id: 'pay-15', jobName: 'Commesso/a – Alfa', gross: null, net: { monthly: 1400, payments: 13 } }],
      group: 'OC5', age: 'Y_LT30', updatedAt: 'x',
    });
    assert.deepEqual(cleanCareer({ group: 'toString', age: 3 }), { pay: [], group: null, age: null, updatedAt: '' });
    assert.deepEqual(cleanCareer(null).pay, []);
    assert.equal(cleanCareer({ pay: Array.from({ length: 120 }, () => ok) }).pay.length, 100);
  });

  it('writes and reads a month', () => {
    for (const m of ['1999-12', '2000-01', '2021-10']) assert.equal(writeMonth(readMonth(m)), m);
  });
});

describe('a job keeps its id when the CV is read again', () => {
  const alfa = job('exp-1', '2015', '2018', { employer: 'Alfa S.r.l.' });
  const beta = job('exp-2', 'marzo 2019', 'oggi', { employer: 'Beta' });
  const read = (e: CvExperience, more: Partial<CvExperience> = {}): CvExperience => ({ ...e, id: 'exp-9', ...more });
  const ids = (filled: CvExperience[], saved: CvExperience[]) => keepIds(filled, saved).map((e) => (saved.some((s) => s.id === e.id) ? e.id : 'new'));

  it('in another order, with one missing, or with its dates and company written another way', () => {
    assert.deepEqual(ids([read(beta), read(alfa)], [alfa, beta]), ['exp-2', 'exp-1']);
    assert.deepEqual(ids([read(beta)], [alfa, beta]), ['exp-2']);
    assert.deepEqual(ids([read(alfa, { employer: 'ALFA SRL', from: '01/2015', role: 'Addetto/a vendite' })], [alfa, beta]), ['exp-1']);
    assert.deepEqual(ids([read(alfa, { from: '' })], [alfa]), ['exp-1']);
    assert.deepEqual(ids([read(alfa, { from: '', role: 'Cassiere/a' })], [alfa]), ['new']);
  });

  it('with the same role at the same company in another year, as seasonal work is', () => {
    const summer = job('exp-3', 'giugno 2021', 'settembre 2021', { employer: 'Lido' });
    const next = job('exp-4', 'giugno 2022', 'settembre 2022', { employer: 'Lido' });
    assert.deepEqual(ids([read(next), read(summer)], [summer, next]), ['exp-4', 'exp-3']);
    assert.deepEqual(ids([read(next)], [summer, next]), ['exp-4']);
    assert.deepEqual(ids([read(next)], [summer]), ['new']);
  });

  it('with two jobs at the same company in the same year, by role and month', () => {
    const bar = job('exp-1', 'giugno 2021', 'settembre 2021', { employer: 'Lido', role: 'Barista' });
    const room = job('exp-2', 'ottobre 2021', 'dicembre 2021', { employer: 'Lido', role: 'Cameriere/a' });
    assert.deepEqual(ids([read(room), read(bar)], [bar, room]), ['exp-2', 'exp-1']);
    assert.deepEqual(ids([read(room)], [bar]), ['new']);
    // Only one of the two changed: still that job
    assert.deepEqual(ids([read(bar, { role: 'Barman/Barlady' })], [bar]), ['exp-1']);
    assert.deepEqual(ids([read(bar, { from: 'maggio 2021' })], [bar]), ['exp-1']);
    assert.deepEqual(ids([read(bar), read(room, { role: 'Cameriere/a di sala' })], [bar, room]), ['exp-1', 'exp-2']);
  });

  it('and doesn\'t guess between two that look the same', () => {
    const [a, b] = [job('exp-5', '2021', '2021', { employer: 'Lido' }), job('exp-6', '2021', '2021', { employer: 'Lido' })];
    assert.deepEqual(ids([read(a), read(b)], [a, b]), ['new', 'new']);
    assert.deepEqual(ids([read(a)], [a, b]), ['new']);
    assert.deepEqual(ids([read(a), read(a)], [a]), ['new', 'new']);
    const [c, d] = [job('exp-7', '2020', '2021', { employer: '' }), job('exp-8', '2020', '2021', { employer: '', role: 'Barista' })];
    assert.deepEqual(ids([read(d), read(c)], [c, d]), ['exp-8', 'exp-7']);
    assert.deepEqual(ids([read(c, { from: '2019' })], [c]), ['new']);
  });

  it('never takes an id used before', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const id = newId('exp', seen);
      assert.match(id, /^exp-[a-z0-9]{6}$/);
      assert.equal(seen.has(id), false);
      seen.add(id);
    }
    assert.equal(new Set(keepIds([read(alfa), read(beta)], []).map((e) => e.id)).size, 2);
  });
});
