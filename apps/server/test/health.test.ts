import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

// The database and the profiles on a scratch folder: never the real ones
process.env.DATA_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
process.env.PRIVATE_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
const db = await import('../src/db.ts');
const { sourceHealth, sourceProblem } = await import('../src/health.ts');
const { untilNextRun } = await import('../src/pipeline.ts');

const HOUR = 3_600_000;
const row = (id: 'jooble' | 'freehire' | 'adzuna' | 'linkedin') => db.sourceStatuses().find((r) => r.source === id);
const fake = (id: 'jooble' | 'freehire' | 'adzuna' | 'linkedin', pausedUntil = 0) => ({
  id, label: id, enabled: () => true, pollMinutes: () => 60, pausedUntil: () => pausedUntil,
});
const at = { running: false, nextRunAt: null };

describe('source health, one result per search run', () => {
  it('counts a run where some searches answered as working, with its errors kept apart', () => {
    db.recordSourceRun('freehire', { found: 12, fresh: 3, ok: true, error: 'segretario: HTTP 500 from freehire.me' });
    const r = row('freehire')!;
    assert.equal(r.last_ok_at, r.last_run_at);
    assert.equal(r.last_error, 'segretario: HTTP 500 from freehire.me');
    const health = sourceHealth(fake('freehire'), r, at);
    assert.equal(health.state, 'partial');
    assert.match(health.note!, /Alcune ricerche/);
    // Not a problem: the source works
    assert.equal(sourceProblem(fake('freehire'), r, Date.now() + 2 * HOUR), undefined);
  });

  it('says a run where every search failed is failing, and keeps the last working run', async () => {
    const before = row('freehire')!.last_ok_at;
    await new Promise((r) => setTimeout(r, 5)); // a later run, not the same millisecond
    db.recordSourceRun('freehire', { found: 0, fresh: 0, ok: false, error: 'segretario: fetch failed' });
    const r = row('freehire')!;
    assert.equal(r.last_ok_at, before);
    assert.notEqual(r.last_ok_at, r.last_run_at);
    const health = sourceHealth(fake('freehire'), r, at);
    assert.equal(health.state, 'failing');
    assert.match(health.note!, /non ha risposto/);
  });

  it('tells Telegram after a day without a working search', () => {
    const r = row('freehire')!;
    assert.equal(sourceProblem(fake('freehire'), r, Date.now() + 2 * HOUR), undefined);
    const problem = sourceProblem(fake('freehire'), r, Date.now() + 25 * HOUR);
    assert.equal(problem?.key, 'source:freehire');
    assert.equal(problem?.telegram, true);
    assert.match(problem!.text, /nessuna ricerca riuscita da 25 ore/);
  });

  it('never tells Telegram about a pause still running, and says when it resumes', () => {
    db.recordSourceRun('linkedin', { found: 0, fresh: 0, ok: false, error: 'Il sito ha chiesto di rallentare: in pausa fino alle 18:00.' });
    const now = Date.now() + 25 * HOUR;
    const paused = fake('linkedin', now + 2 * HOUR);
    const problem = sourceProblem(paused, row('linkedin'), now);
    assert.equal(problem?.telegram, false);
    const health = sourceHealth(paused, row('linkedin'), { ...at, now });
    assert.equal(health.state, 'paused');
    assert.match(health.note!, /riprendo da solo/);
    // Once the pause is over, a source still not working is worth a message
    assert.equal(sourceProblem(fake('linkedin'), row('linkedin'), now)?.telegram, true);
  });

  it('uses the source\'s own words for its pause, and counts runs without postings only when they worked', () => {
    const adzuna = { ...fake('adzuna', Date.now() + HOUR), pauseNote: 'Finite le ricerche gratuite di oggi: riprendo domani.' };
    assert.equal(sourceHealth(adzuna, undefined, at).note, adzuna.pauseNote);
    db.recordSourceRun('adzuna', { found: 0, fresh: 0, ok: true, error: 'commesso: HTTP 500' });
    db.recordSourceRun('adzuna', { found: 0, fresh: 0, ok: true });
    assert.equal(row('adzuna')!.zero_runs, 2);
    db.recordSourceRun('adzuna', { found: 0, fresh: 0, ok: false, error: 'fetch failed' });
    assert.equal(row('adzuna')!.zero_runs, 0);
  });
});

describe('source timers', () => {
  const source = (pausedUntil = 0) => ({ pollMinutes: () => 60, pausedUntil: () => pausedUntil });

  it('wait for the rest of the interval since the last run', () => {
    const now = Date.now();
    assert.equal(untilNextRun(source(), new Date(now - 20 * 60_000).toISOString(), now), 40 * 60_000);
    assert.equal(untilNextRun(source(), new Date(now - 3 * HOUR).toISOString(), now), 0);
    assert.equal(untilNextRun(source(), null, now), 0);
  });

  it('wait for the end of a pause, even when the interval is over', () => {
    const now = Date.now();
    const wait = untilNextRun(source(now + 2 * HOUR), new Date(now - 3 * HOUR).toISOString(), now);
    assert.ok(wait > 2 * HOUR && wait <= 2 * HOUR + 10_000, `waits ${wait} ms`);
    // A pause shorter than the interval doesn't shorten it
    assert.equal(untilNextRun(source(now + 60_000), new Date(now).toISOString(), now), HOUR);
  });
});
