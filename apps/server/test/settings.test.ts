import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

// The settings live in the database: a scratch folder, never the real one
process.env.DATA_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
const { adzunaEveryHours, appSettings, braveDue, braveRefreshMonths, updateSettings } = await import('../src/settings.ts');

describe('how often to search on Adzuna', () => {
  it('is as often as the free limit allows until chosen, then 1 to 24 hours', () => {
    assert.equal(adzunaEveryHours(), null);
    assert.equal(updateSettings({ adzunaEveryHours: 12 }), undefined);
    assert.equal(adzunaEveryHours(), 12);
    const s = appSettings(3, { used: 1, monthly: 900, week: 1, weekly: 175 });
    assert.deepEqual([s.adzuna.everyHours, s.adzuna.minHours, s.brave.used], [12, 3, 1]);
    assert.match(updateSettings({ adzunaEveryHours: 48 }) ?? '', /da 1 a 24/);
    assert.match(updateSettings({ adzunaEveryHours: 2.5 }) ?? '', /da 1 a 24/);
    assert.equal(adzunaEveryHours(), 12);
    assert.equal(updateSettings({ adzunaEveryHours: null }), undefined);
    assert.equal(adzunaEveryHours(), null);
  });
});

describe('how often a company is searched on Brave again', () => {
  const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
  it('is after 3 months unless chosen, never when chosen so, and right away when never searched', () => {
    assert.equal(braveRefreshMonths(), 3);
    assert.equal(braveDue(undefined), true);
    assert.equal(braveDue(daysAgo(40)), false);
    assert.equal(braveDue(daysAgo(100)), true);
    assert.equal(updateSettings({ braveRefreshMonths: 1 }), undefined);
    assert.equal(braveDue(daysAgo(40)), true);
    assert.equal(updateSettings({ braveRefreshMonths: 0 }), undefined);
    assert.equal(braveDue(daysAgo(400)), false);
    assert.match(updateSettings({ braveRefreshMonths: 2 }) ?? '', /1, 3, 6 o 12 mesi/);
    assert.equal(braveRefreshMonths(), 0);
  });
});
