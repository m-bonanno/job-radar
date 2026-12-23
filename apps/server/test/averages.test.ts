import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AVERAGES, AVERAGES_YEAR, PRICES } from '../../../shared/averages.ts';
import { averagesSource, readAverages, readPrices, type Table } from '../src/averages.ts';

// The figures of Eurostat that ship with the code (`npm run averages:update`). When they are refreshed, the ones below
// are updated with them, on purpose; nothing is fetched.

const mean = (year: number) => {
  const months = PRICES.slice((year - 1996) * 12, (year - 1995) * 12);
  assert.equal(months.length, 12);
  return Math.round(months.reduce((a, b) => a + b) / 12 * 10) / 10;
};

describe('the figures of Eurostat', () => {
  it('has the prices of every month from January 1996, as Eurostat publishes them by year', () => {
    assert.ok(PRICES.every((p) => p > 0));
    assert.deepEqual([PRICES.length, PRICES[0], PRICES.at(-1)], [371, 67.5, 131.6]);
    assert.deepEqual(Array.from({ length: 30 }, (_, i) => mean(1996 + i)), [
      68.5, 69.8, 71.2, 72.3, 74.2, 75.9, 77.9, 80.1, 81.9, 83.7, 85.6, 87.3, 90.4, 91.1, 92.6, 95.3, 98.4, 99.7, 99.9, 100, 99.9,
      101.3, 102.5, 103.2, 103, 105, 114.2, 120.9, 122.3, 124.3,
    ]);
  });

  it('has the average pay of every group of jobs at every age', () => {
    assert.equal(AVERAGES_YEAR, 2022);
    assert.deepEqual(Object.entries(AVERAGES).map(([group, by]) => [group, by.TOTAL, by.Y_LT30, by['Y30-49'], by.Y_GE50]), [
      ['TOTAL', 36715, 27060, 35562, 41158],
      ['OC1', 129937, 36063, 107117, 149402],
      ['OC2', 44773, 30003, 42731, 49228],
      ['OC3', 42419, 30974, 40902, 48537],
      ['OC4', 34349, 26192, 33237, 38268],
      ['OC5', 27782, 24691, 27921, 29478],
      ['OC6', 27911, 27566, 27699, 28300],
      ['OC7', 30259, 25338, 30518, 31948],
      ['OC8', 31577, 28044, 31433, 32703],
      ['OC9', 25128, 23768, 25446, 25225],
    ]);
  });
});

const groups = ['TOTAL', 'OC1', 'OC2', 'OC3', 'OC4', 'OC5', 'OC6', 'OC7', 'OC8', 'OC9'];
const ages = ['TOTAL', 'Y20-29', 'Y_LT30', 'Y30-49', 'Y_GE50'];

/** An answer in Eurostat's shape, with invented figures: one for each combination, in the dimensions' order */
function table(dims: Record<string, string[]>, figureOf: (at: number) => unknown): Table {
  const size = Object.values(dims).map((v) => v.length);
  return {
    id: Object.keys(dims), size,
    value: Object.fromEntries(Array.from({ length: size.reduce((a, b) => a * b, 1) }, (_, i) => [i, figureOf(i)])),
    dimension: Object.fromEntries(Object.entries(dims).map(([k, v]) => [k, { category: { index: Object.fromEntries(v.map((c, i) => [c, i])) } }])),
  };
}
const months = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'].map((m) => `1996-${m}`);

describe('reading them from Eurostat', () => {
  it('reads the prices, a line a year', () => {
    const prices = readPrices(table({ freq: ['M'], time: [...months, '1997-01'] }, (i) => 60 + i));
    assert.deepEqual(prices, Array.from({ length: 13 }, (_, i) => 60 + i));
    const pay = readAverages(table({ isco08: groups, age: ages, time: ['2022'] }, (i) => 1000 + i));
    assert.deepEqual(pay.averages.OC1, { TOTAL: 1005, Y_LT30: 1007, 'Y30-49': 1008, Y_GE50: 1009 });
    const source = averagesSource(prices, pay);
    assert.match(source, /60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71,\n {2}72,\n\]/);
    assert.match(source, /OC1: \{ TOTAL: 1005, Y_LT30: 1007, 'Y30-49': 1008, Y_GE50: 1009 \}/);
  });

  it('stops when a figure is missing or isn\'t a number', () => {
    assert.throws(() => readPrices(table({ time: months }, (i) => (i === 5 ? null : 60))), /no figure/);
    assert.throws(() => readPrices(table({ time: months.filter((m) => m !== '1996-06') }, () => 60)), /1996-06 is missing/);
    assert.throws(() => readPrices(table({ time: months.slice(1) }, () => 60)), /start in 1996-02/);
    assert.throws(() => readPrices(table({ time: months, geo: ['IT', 'FR'] }, () => 60)), /no geo/);
    assert.throws(() => readAverages(table({ isco08: groups, age: ages, time: ['2022'] }, (i) => (i === 8 ? ':' : 1000))), /no figure/);
    assert.throws(() => readAverages(table({ isco08: groups.slice(1), age: ages, time: ['2022'] }, () => 1000)), /no isco08 TOTAL/);
  });
});
