import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

// The database and the profiles on a scratch folder: never the real ones
process.env.DATA_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
process.env.PRIVATE_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
const db = await import('../src/db.ts');
const { sourceHealth, sourceProblem, stoppedSince, storageProblems } = await import('../src/health.ts');
const { startPolling, untilNextRun } = await import('../src/pipeline.ts');

const HOUR = 3_600_000;
const row = (id: 'jooble' | 'freehire' | 'adzuna' | 'linkedin') => db.sourceStatuses().find((r) => r.source === id);
const fake = (id: 'jooble' | 'freehire' | 'adzuna' | 'linkedin', pausedUntil = 0) => ({
  id, enabled: () => true, pollMinutes: () => 60, pausedUntil: () => pausedUntil,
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
    assert.match(problem!.text, /nessuna ricerca riuscita da 25 ore\.$/);
    // The site's answer only behind «Dettagli tecnici», and the way to the sources (#160)
    assert.equal(problem?.detail, r.last_error);
    assert.deepEqual(problem?.action, { label: 'Apri le fonti', section: 'fonti' });
  });

  it('never tells Telegram about a pause still running while the other sources work, and says when it resumes', () => {
    db.recordSourceRun('linkedin', { found: 0, fresh: 0, ok: false, error: 'Il sito ha chiesto di rallentare: in pausa fino alle 18:00.' });
    const now = Date.now() + 25 * HOUR;
    const paused = fake('linkedin', now + 2 * HOUR);
    const problem = sourceProblem(paused, row('linkedin'), now, true);
    assert.equal(problem?.telegram, false);
    // With no other source working the pause stops the alerts: worth a message
    assert.equal(sourceProblem(paused, row('linkedin'), now, false)?.telegram, true);
    const health = sourceHealth(paused, row('linkedin'), { ...at, now });
    assert.equal(health.state, 'paused');
    assert.match(health.note!, /riprendo da solo/);
    // Once the pause is over, a source still not working is worth a message
    assert.equal(sourceProblem(fake('linkedin'), row('linkedin'), now)?.telegram, true);
  });

  it('tells Telegram about a source in its backoff only after 3 days, saying whether the others still work', () => {
    const lastOk = Date.parse(row('freehire')!.last_ok_at!);
    const backoff = (pausedUntil: number) => ({ ...fake('freehire', pausedUntil), backingOff: () => true });
    const after30h = sourceProblem(backoff(lastOk + 31 * HOUR), row('freehire'), lastOk + 30 * HOUR, true);
    assert.equal(after30h?.telegram, false, 'shown on Stato, not told yet');
    // Between two pauses it is still the backoff, not a source that broke
    const between = sourceProblem(backoff(0), row('freehire'), lastOk + 73 * HOUR, true);
    assert.equal(between?.telegram, true);
    assert.equal(between?.text, 'freehire è in pausa: gli annunci arrivano dalle altre fonti. Nessuna ricerca riuscita da 3 giorni: il sito ha chiesto di rallentare.');
    const alone = sourceProblem(backoff(0), row('freehire'), lastOk + 30 * HOUR, false);
    assert.match(alone!.text, /^freehire è in pausa\. Nessuna/);
    assert.equal(alone?.telegram, true, 'no other source works: the alerts stopped');
  });

  it('doesn\'t say there is nothing to do about a pause that Stato tells to fix: Jooble\'s, once it is a problem (#311)', () => {
    db.recordSourceRun('jooble', { found: 5, fresh: 1, ok: true });
    const note = (id: 'jooble' | 'linkedin', hours: number) => {
      const now = Date.now() + hours * HOUR;
      const paused = fake(id, now + 2 * HOUR);
      return { note: sourceHealth(paused, row(id), { ...at, now }).note!, problem: sourceProblem(paused, row(id), now, true)?.text };
    };
    assert.match(note('jooble', 2).note, /Non serve fare niente\./);
    const day = note('jooble', 26);
    assert.match(day.problem!, /it\.jooble\.org\/api\/about/, 'a new key to ask for');
    assert.match(day.note, /riprendo da solo .*\. Ultima ricerca riuscita 26 ore fa\.$/);
    assert.doesNotMatch(day.note, /Non serve/);
    // LinkedIn's ends by itself, however long
    assert.match(note('linkedin', 26).note, /Non serve fare niente\./);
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

describe('alerts stopped, for the job seeker', () => {
  const now = Date.parse('2026-12-02T12:00:00Z');
  const ago = (h: number) => new Date(now - h * HOUR).toISOString();
  const on = (id: 'jooble' | 'freehire', enabled = true) => ({ id, enabled: () => enabled });
  const rows = (freehire: string | null, jooble: string | null = null, lastRun = freehire) => [
    { source: 'freehire' as const, last_ok_at: freehire, last_run_at: lastRun }, { source: 'jooble' as const, last_ok_at: jooble, last_run_at: jooble },
  ];
  const both = [on('freehire'), on('jooble')];

  it('when no source had a working search for a day, since the last one', () => {
    assert.equal(stoppedSince(both, rows(ago(23), ago(30)), null, now, now - 5 * HOUR), null);
    assert.equal(stoppedSince(both, rows(ago(26), ago(30)), null, now, now - 5 * HOUR), now - 26 * HOUR);
    // A source switched off doesn't keep the radar going
    assert.equal(stoppedSince([on('freehire'), on('jooble', false)], rows(ago(26), ago(1)), null, now, now - 5 * HOUR), now - 26 * HOUR);
  });

  it('not right after a start (the computer was off: told apart), nor on an install that never worked', () => {
    assert.equal(stoppedSince(both, rows(ago(40)), null, now, now - HOUR), null);
    assert.equal(stoppedSince(both, rows(null), null, now, now - 5 * HOUR), null);
  });

  it('right after a start when they had stopped before the computer was off, once a search fails again', () => {
    const told = (lastOk: number, before: number, lastRun: string) =>
      stoppedSince(both, rows(ago(lastOk), null, lastRun), null, now, now - HOUR, null, now - before * HOUR);
    assert.equal(told(60, 20, ago(21)), null, 'no search yet');
    assert.equal(told(60, 20, ago(0.5)), now - 60 * HOUR);
    assert.equal(told(40, 20, ago(0.5)), null, 'it had been 20 hours: the computer was off for the others');
  });

  it('when the AI has not answered for 2 hours', () => {
    assert.equal(stoppedSince(both, rows(ago(1)), now - HOUR, now, now - 5 * HOUR), null);
    assert.equal(stoppedSince(both, rows(ago(1)), now - 3 * HOUR, now, now - 5 * HOUR), now - 3 * HOUR);
  });

  it('not for an AI still to install: there were no alerts to stop (#225)', () => {
    assert.equal(stoppedSince(both, rows(ago(1)), now - 30 * HOUR, now, now - 5 * HOUR, 'no-model'), null);
    assert.equal(stoppedSince(both, rows(ago(1)), now - 30 * HOUR, now, now - 5 * HOUR, 'no-ollama'), null);
    // The sources still count
    assert.equal(stoppedSince(both, rows(ago(26)), now - 30 * HOUR, now, now - 5 * HOUR, 'no-model'), now - 26 * HOUR);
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

  it('look at the date again every 5 minutes at most: on Linux a timer stands still while the computer sleeps', (t) => {
    db.recordSourceRun('jooble', { found: 0, fresh: 0, ok: true });
    const set = t.mock.method(globalThis, 'setTimeout', () => 0);
    startPolling();
    assert.ok(Math.max(...set.mock.calls.map((c) => Number(c.arguments[1]))) <= 5 * 60_000);
  });
});

describe('database copies and disk space on the status page and Telegram', () => {
  const now = Date.parse('2026-12-02T12:00:00Z');
  const hoursAgo = (h: number) => new Date(now - h * HOUR).toISOString();
  const keys = (...args: Parameters<typeof storageProblems>) => storageProblems(...args).map((p) => p.key);

  it('says nothing while the copies are recent and the disk has room', () => {
    assert.deepEqual(keys({ lastAt: hoursAgo(20), error: null }, 50e9, now), []);
    // A new install before its first copy
    assert.deepEqual(keys({ lastAt: null, error: null }, 50e9, now), []);
  });

  it('warns after two days without a copy, with the reason when the daily one failed', () => {
    const [p] = storageProblems({ lastAt: hoursAgo(72), error: 'disk I/O error' }, 50e9, now);
    assert.equal(p.key, 'backup');
    assert.equal(p.telegram, true);
    assert.equal(p.text, 'Nessuna copia del database da 3 giorni.');
    assert.equal(p.detail, 'disk I/O error');
    assert.deepEqual(keys({ lastAt: null, error: 'unable to open database file' }, 50e9, now), ['backup']);
  });

  it('warns when less than 2 GB are free', () => {
    const [p] = storageProblems({ lastAt: hoursAgo(1), error: null }, 1.43e9, now);
    assert.equal(p.key, 'disk');
    assert.match(p.text, /^Spazio su disco quasi finito: 1,4 GB liberi\./);
    assert.deepEqual(keys({ lastAt: hoursAgo(1), error: null }, null, now), []);
  });
});
