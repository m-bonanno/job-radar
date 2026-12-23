import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { createElement, type ComponentProps, type FunctionComponent } from 'react';
import { emptyCareer, monthOf, payLines, payNow, readJobs, rises, summary, type CareerJob } from '../../../shared/career.ts';
import type { Career, CvExperience, PayRow } from '../../../shared/types.ts';
import {
  draftOf, gapsBefore, growthWhen, keepingUp, newPay, payRuns, payText, readAmount, readPay, riseText, yearTicks, type PayDraft,
} from '../src/lib/career.ts';

// «La mia carriera» (#338): its words, its form, where things are on the charts, and the page in each state. The figures are
// tested with shared/career.ts (apps/server/test/career.test.ts). Invented jobs and pay; today is December 2026
register('./tsx-loader.ts', import.meta.url);

const NOW = monthOf(2026, 12);
const job = (id: string, role: string, employer: string, from: string, to: string): CvExperience => ({ id, role, employer, place: 'Bergamo', from, to, points: [] });
const GYM = job('gym', 'Receptionist', 'Palestra Orobia', 'gennaio 2025', 'oggi');
const OFFICE = job('office', 'Segretario/a', 'Studio Bianchi', 'settembre 2018', 'giugno 2024');
const SHOP = job('shop', 'Addetto/a vendite', 'Moda Più', 'marzo 2015', 'maggio 2018');
const pay = (jobId: string, from: string, gross: number, hours = 40): PayRow => ({ id: `${jobId}-${from}`, jobId, jobName: '', from, gross, net: null, hours });
const net = (jobId: string, from: string, monthly: number, payments = 13): PayRow =>
  ({ id: `${jobId}-${from}`, jobId, jobName: '', from, gross: null, net: { monthly, payments }, hours: 40 });
const PAY = [pay('shop', '2015-03', 13_200, 30), pay('office', '2018-09', 19_800), pay('office', '2022-07', 22_600), pay('gym', '2025-01', 24_200)];

function figures(experiences: CvExperience[], rows: PayRow[]) {
  const { jobs, unread } = readJobs(experiences, NOW);
  const lines = payLines(jobs, rows);
  return { jobs, lines, rises: rises(jobs, lines), now: payNow(jobs, unread, lines, NOW), growth: summary(jobs, unread, lines, NOW).growth };
}

describe('the words of a pay', () => {
  it('says what was written, cents too, and what is only an estimate', () => {
    assert.equal(payText(pay('gym', '2025-01', 24_200)), "24.200 € lordi l'anno · 40 ore");
    assert.equal(payText(pay('gym', '2025-01', 9_800.5, 1)), "9.800,50 € lordi l'anno · 1 ora");
    assert.match(payText(net('gym', '2025-01', 1450)), /^1\.450 € netti al mese per 13 mensilità, circa [\d.]+ € lordi l'anno \(stima\) · 40 ore$/);
  });

  it('puts the prices of the same months beside a rise, or says there are none', () => {
    const { rises: all } = figures([GYM, OFFICE, SHOP], PAY);
    assert.match(riseText(all.get('office-2022-07')!), /^Rispetto a prima \+2\.800 € \(\+14,1%\), prezzi nello stesso periodo \+[\d,]+%\.$/);
    assert.match(riseText(all.get('office-2018-09')!), /, riportato a 40 ore, prezzi/);
    assert.equal(riseText({ euros: 0, percent: 0, prices: 0.02, real: -0.02, scaled: false }), 'Come prima, prezzi nello stesso periodo +2%.');
    assert.match(riseText({ euros: -900, percent: -0.05, prices: null, real: null, scaled: false }), /^Rispetto a prima -900 € \(-5%\), e prima del 1996/);
  });

  it('says from when to when the growth goes, also for who is not working now', () => {
    assert.equal(growthWhen(figures([GYM, OFFICE], PAY).growth!), 'da settembre 2018 a oggi');
    assert.equal(growthWhen(figures([OFFICE], PAY).growth!), "da settembre 2018 a giugno 2024, fine dell'ultimo lavoro");
  });
});

describe('the form of a pay', () => {
  const draft = (change: Partial<PayDraft> = {}): PayDraft => ({ month: 3, year: '2021', kind: 'gross', amount: '22.000', payments: 13, hours: '40', ...change });
  const problems = (d: PayDraft, others: PayRow[] = []) => {
    const read = readPay(d, others, NOW);
    return 'problems' in read ? Object.keys(read.problems) : [];
  };

  it('reads an amount as people write it', () => {
    const read: [string, number | null][] = [
      ['22.000', 22_000], ['22000', 22_000], ['22.000,50', 22_000.5], ['1.450 €', 1450], ['1450.5', 1450.5], ['1450,50', 1450.5], ['1.000.000', 1_000_000],
      ['', null], ['circa 22000', null], ['22k', null], ['-5', null], ['1.45.0', null],
    ];
    for (const [text, amount] of read) assert.equal(readAmount(text), amount, text);
  });

  it('gives a pay, gross or net, or says which field to correct', () => {
    assert.deepEqual(readPay(draft(), [], NOW), { from: '2021-03', gross: 22_000, net: null, hours: 40 });
    assert.deepEqual(readPay(draft({ kind: 'net', amount: '1.450', payments: 14, hours: '37,5' }), [], NOW),
      { from: '2021-03', gross: null, net: { monthly: 1450, payments: 14 }, hours: 37.5 });
    assert.deepEqual(problems(draft({ amount: '' })), ['amount']);
    assert.deepEqual(problems(draft({ year: '21', amount: '5', hours: '90' })), ['year', 'amount', 'hours']);
    assert.deepEqual(problems(draft({ month: 1, year: '2027' })), ['year']);
    assert.deepEqual(problems(draft(), [pay('gym', '2021-03', 20_000)]), ['year']);
  });

  it('opens on a pay as it was written: saved again untouched, nothing changes', () => {
    for (const row of [pay('gym', '2025-01', 24_200), pay('gym', '2025-02', 24_200.75, 37.5), net('gym', '2025-12', 1450.5, 14)]) {
      const { from, gross, net: monthly, hours } = row;
      assert.deepEqual(readPay(draftOf(row), [], NOW), { from, gross, net: monthly, hours });
    }
  });

  it('proposes the first month of the job, then this one, or the last of a job that is over', () => {
    const { jobs } = figures([GYM, OFFICE], []);
    const months = (j: CareerJob) => [0, 1].map((rows) => { const d = newPay(j, rows, NOW); return `${d.month}/${d.year}`; });
    assert.deepEqual(jobs.map(months), [['9/2018', '6/2024'], ['1/2025', '12/2026']]);
  });
});

describe('where things are on the charts', () => {
  it('draws a step at each change, and nothing between two jobs', () => {
    const runs = payRuns(figures([GYM, OFFICE], PAY).lines);
    assert.deepEqual(runs.map((r) => r.map((p) => p.gross)), [[19_800, 19_800, 22_600, 22_600], [24_200, 24_200]]);
    assert.equal(runs[0]!.at(-1)!.at, monthOf(2024, 7));
    assert.equal(runs[1]![0]!.at, monthOf(2025, 1));
  });

  it('goes on from the same job\'s pay when another job ended that month', () => {
    const jobs = [job('side', '', 'Bar', '01/2014', '12/2016'), job('main', '', 'Alfa', '01/2015', 'oggi')];
    const runs = payRuns(figures(jobs, [pay('side', '2014-01', 8000, 12), pay('main', '2015-01', 20_000), pay('main', '2017-01', 22_000)]).lines);
    assert.deepEqual(runs.map((r) => r.map((p) => p.gross)), [[8000, 8000], [20_000, 20_000, 22_000, 22_000]]);
  });

  it('ends the line of the prices as far from the pay as «Crescita oltre i prezzi» says, with other hours too', () => {
    for (const experiences of [[GYM, OFFICE], [GYM, OFFICE, SHOP], [OFFICE, SHOP]]) {
      const { lines, growth, now } = figures(experiences, PAY);
      const last = keepingUp(lines, growth).at(-1)!;
      assert.ok(Math.abs(now!.line.gross / last.gross - 1 - growth!.real!.total) < 1e-9);
    }
    assert.deepEqual(keepingUp([], null), []);
  });

  it('writes as many years as there is room for, none cut by an edge', () => {
    const [start, end] = [monthOf(2015, 3), monthOf(2027, 1)];
    const years = (width: number) => yearTicks((at) => ((at - start) / (end - start)) * width, start, end, width).map((at) => at / 12);
    assert.deepEqual(years(240), [2020, 2025]);
    assert.deepEqual(years(500), [2016, 2018, 2020, 2022, 2024, 2026]);
  });

  it('names the months between two jobs, only when the dates say so', () => {
    const gaps = (...experiences: CvExperience[]) => [...gapsBefore(readJobs(experiences, NOW).jobs)];
    assert.deepEqual(gaps(GYM, OFFICE, SHOP), [['office', '3 mesi senza lavoro registrato'], ['gym', '6 mesi senza lavoro registrato']]);
    assert.deepEqual(gaps(job('b', '', 'Beta', '2018', '2020'), job('a', '', 'Alfa', '2015', '2018')), []);
    assert.deepEqual(gaps(job('b', '', 'Beta', '2019', '2021'), job('a', '', 'Alfa', '2015', '2018')), []);
    assert.deepEqual(gaps(job('b', '', 'Beta', '2019', '2021'), job('a', '', 'Alfa', '2015', 'dicembre 2018')), []);
    assert.match(gaps(job('b', '', 'Beta', '2021', '2022'), job('a', '', 'Alfa', '2015', '2018'))[0]![1], /^Circa /);
    // Another job was still going on
    assert.deepEqual(gaps(GYM, OFFICE, job('long', '', 'Lunga', '2010', 'oggi')), []);
  });
});

describe('the page', () => {
  const noop = async () => undefined;
  async function page(jobs: CvExperience[], career: Partial<Career> = {}, localAi = false) {
    const { Career: Page } = await import('../src/career/CareerPage.tsx');
    const { renderToStaticMarkup } = await import('./markup.ts');
    const props: ComponentProps<typeof Page> = { shown: { career: { ...emptyCareer(), ...career }, jobs, localAi }, go: () => undefined, tell: async () => '', onChange: noop, now: NOW };
    return load(renderToStaticMarkup(createElement(Page as FunctionComponent<typeof props>, props)));
  }
  const titles = async (...of: Parameters<typeof page>) => (await page(...of))('h3').map((_, h) => load(h).text()).get();

  it('sends to «Il tuo CV» with no job, and shows only what there is to show', async () => {
    const empty = await page([]);
    assert.match(empty('button').text(), /^Vai a «Il tuo CV»$/);
    assert.equal(empty('h3').length, 0);
    assert.deepEqual(await titles([GYM]), ['I tuoi lavori', 'Gli stipendi']);
    assert.deepEqual(await titles([GYM], { pay: PAY.slice(3) }), ['I tuoi lavori', 'Rispetto alla media italiana', 'Gli stipendi']);
    assert.deepEqual(await titles([GYM, OFFICE, SHOP], { pay: PAY }), ['Lo stipendio nel tempo', 'I tuoi lavori', 'Rispetto alla media italiana', 'Gli stipendi']);
  });

  it('offers the AI\'s words only with an AI at home and a growth to tell', async () => {
    const offered = async (...of: Parameters<typeof page>) => /Fatti raccontare la crescita dall'AI/.test((await page(...of))('button').text());
    assert.equal(await offered([GYM, OFFICE], { pay: PAY }, true), true);
    assert.equal(await offered([GYM, OFFICE], { pay: PAY }, false), false);
    assert.equal(await offered([GYM], { pay: PAY.slice(3) }, true), false);
  });

  it('says «ai prezzi di oggi» only of a last pay it has prices for', async () => {
    const own = async (from: string, to: string, since: string) =>
      (await page([job('old', 'Segretario/a', 'Studio', from, to)], { pay: [pay('old', since, 12_000)] }))('main, body').text();
    assert.match(await own('2010', '2015', '2010-03'), /Il tuo ultimo stipendio, ai prezzi di oggi/);
    const before = await own('1985', '1994', '1986-03');
    assert.match(before, /Il tuo ultimo stipendio/);
    assert.doesNotMatch(before, /ultimo stipendio, ai prezzi di oggi/);
  });

  it('gives the four figures, and only those that can be worked out', async () => {
    const names = async (...of: Parameters<typeof page>) => (await page(...of))('dt').map((_, dt) => load(dt).text()).get();
    assert.deepEqual(await names([GYM, OFFICE], { pay: PAY }), ['Anni di lavoro', 'Aziende', 'Crescita dello stipendio', 'Crescita oltre i prezzi']);
    assert.deepEqual(await names([GYM, OFFICE]), ['Anni di lavoro', 'Aziende']);
    assert.deepEqual(await names([GYM]), ['Anni di lavoro', 'Azienda']);
  });

  it('has every pay in words, with a button of its own to correct it', async () => {
    const $ = await page([GYM, OFFICE, SHOP], { pay: PAY });
    for (const row of PAY) assert.ok($('main, body').text().includes(payText(row).split(' · ')[0]!), row.id);
    const names = $('button[aria-label^="Correggi lo stipendio da"]').map((_, b) => $(b).attr('aria-label')).get();
    assert.equal(new Set(names).size, PAY.length);
    // Where they are kept is said once
    assert.equal($('body').text().split("Non vanno nel CV, a un'AI su internet, né su Telegram.").length, 2);
  });

  it('asks which job a pay is of, once the CV no longer has it', async () => {
    const $ = await page([GYM], { pay: [{ ...pay('gone', '2012-01', 15_000), jobName: 'Magazziniere/a · Alfa' }, pay('gym', '2025-01', 24_200)] });
    assert.match($('body').text(), /Di quale lavoro è questo stipendio\?.*Era di «Magazziniere\/a · Alfa»/);
  });

  it('keeps the pay of a job whose dates can\'t be read, and says what to correct', async () => {
    const $ = await page([GYM, job('odd', 'Stagista', 'Beta', 'tanto tempo fa', '')], { pay: [pay('odd', '2010-01', 9_000)] });
    const box = $('h3').filter((_, h) => $(h).text() === 'Da correggere nel CV').closest('.section').text();
    assert.match(box, /Stagista · Beta.*tanto tempo fa.*Da gennaio 2010 · 9\.000 €/);
  });

  it('says an average is an estimate, with its year and its source', async () => {
    const $ = await page([GYM], { pay: PAY.slice(3), group: 'OC4', age: 'Y30-49' });
    const box = $('h3').filter((_, h) => $(h).text() === 'Rispetto alla media italiana').closest('.section').text();
    assert.match(box, /Il tuo stipendio24\.200 €.*Media: Lavoro d'ufficio[\d.]+ € \(stima\).*Media: Lavoro d'ufficio, da 30 a 49 anni[\d.]+ € \(stima\)/);
    assert.match(box, /Media pubblicata per il 2022: .*Fonte: Eurostat/);
  });
});

describe('the plot', () => {
  it('has a point for every pay and a name that says where it starts and ends', async () => {
    const { PayPlot } = await import('../src/career/PayChart.tsx');
    const { renderToStaticMarkup } = await import('./markup.ts');
    const { lines, growth } = figures([GYM, OFFICE, SHOP], PAY);
    const props: ComponentProps<typeof PayPlot> = {
      width: 320, lines, prices: keepingUp(lines, growth), start: monthOf(2015, 3), end: NOW + 1, picked: monthOf(2020, 1), onPick: () => undefined,
    };
    const $ = load(renderToStaticMarkup(createElement(PayPlot as FunctionComponent<typeof props>, props)));
    assert.equal($('svg').first().attr('role'), 'img');
    assert.equal($('svg').first().attr('aria-label'), "Da 13.200 € lordi l'anno di marzo 2015 a 24.200 €. Tutte le cifre sono in «Gli stipendi».");
    // And one more where the finger is
    assert.equal($('circle').length, PAY.length + 1);
    assert.doesNotMatch($.html(), /NaN|undefined/);
  });
});
