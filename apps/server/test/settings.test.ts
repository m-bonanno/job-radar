import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

// The settings live in the database: a scratch folder, never the real one
process.env.DATA_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
const { adzunaEveryHours, appSettings, updateSettings } = await import('../src/settings.ts');

describe('how often to search on Adzuna', () => {
  it('is as often as the free limit allows until chosen, then 1 to 24 hours', () => {
    assert.equal(adzunaEveryHours(), null);
    assert.equal(updateSettings({ adzunaEveryHours: 12 }), undefined);
    assert.equal(adzunaEveryHours(), 12);
    const s = appSettings(3, { used: 1, monthly: 900 });
    assert.deepEqual([s.adzuna.everyHours, s.adzuna.minHours, s.brave.used], [12, 3, 1]);
    assert.match(updateSettings({ adzunaEveryHours: 48 }) ?? '', /da 1 a 24/);
    assert.match(updateSettings({ adzunaEveryHours: 2.5 }) ?? '', /da 1 a 24/);
    assert.equal(adzunaEveryHours(), 12);
    assert.equal(updateSettings({ adzunaEveryHours: null }), undefined);
    assert.equal(adzunaEveryHours(), null);
  });
});
