import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Match } from '../../../shared/types.ts';
import { TRUST_MIN } from '../../../shared/rules.ts';
import { db, createMatch, getMatch, requeueMatch, setSetting, upsertJob, type JobRow, type PendingMatch } from '../src/db.ts';
import { alertWanted, notifyKey } from '../src/bot.ts';
import { processMatch, type MatchDeps } from '../src/pipeline.ts';
import { CloudBusyError, CloudKeyError, CloudRequestError } from '../src/aiErrors.ts';
import { LlmTransientError } from '../src/scorer.ts';
import { updateSettings } from '../src/settings.ts';
import { SourcePausedError } from '../src/sources/http.ts';
import type { Profile, Score, Source } from '../src/types.ts';

// The alert rules and the scorer's step for one match, on the scratch database of test/setup.ts. The AI,
// the job sources and Telegram are fakes: nothing leaves this machine.

const profile = (p: Partial<Profile> = {}): Profile => ({
  id: 'p', name: 'Alex Rossi', location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 10, allowedPlaces: ['Rho'], allowRemote: false },
  tracks: [{ id: 'office', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: [], shiftsOk: false,
  exclude: { keywords: ['provvigion*'] }, languages: '', notes: '', cvFiles: [],
  notify: { telegram: true, minScore: 75, chatId: '-1001234567890' }, ...p,
} as Profile);

describe('which scored jobs go to Telegram (alertWanted)', () => {
  // A bot token (alerts need one), and alerts switched on an hour ago
  assert.equal(updateSettings({ telegramToken: `123456789:${'A'.repeat(35)}` }), undefined);
  const enabledAt = new Date(Date.now() - 3_600_000).toISOString();
  setSetting(notifyKey('p'), enabledAt);
  const now = new Date().toISOString();
  const match = (m: Partial<Match> = {}) => ({
    jobId: 'j', profileId: 'p', status: 'scored', score: 80, trust: 75, firstSeenAt: now, notifiedAt: null, userState: 'new',
    postedAt: null, ...m,
  }) as Match;

  it('sends a good, trusted, new job found after alerts were switched on', () => {
    assert.equal(alertWanted(match(), profile()), true);
    // No trust rating yet (scored before it existed): not held back for it
    assert.equal(alertWanted(match({ trust: null }), profile()), true);
    assert.equal(alertWanted(match({ score: 75, trust: TRUST_MIN }), profile()), true);
    // «Azienda non indicata»: sent, with the reminder to ask for the name (messages.ts)
    assert.equal(alertWanted(match({ trust: 60, anonymous: true, employer: null, publisher: 'Selezioni Rapide' }), profile()), true);
  });

  it('keeps back a weak or suspicious score, and one not scored', () => {
    assert.equal(alertWanted(match({ score: 74 }), profile()), false);
    assert.equal(alertWanted(match({ trust: TRUST_MIN - 1 }), profile()), false);
    assert.equal(alertWanted(match({ status: 'pending', score: null }), profile()), false);
    assert.equal(alertWanted(match({ status: 'filtered' }), profile()), false);
    assert.equal(alertWanted(undefined, profile()), false);
  });

  it('sends nothing found before alerts were switched on, nor posted more than 4 days ago', () => {
    assert.equal(alertWanted(match({ firstSeenAt: new Date(Date.now() - 2 * 3_600_000).toISOString() }), profile()), false);
    assert.equal(alertWanted(match({ postedAt: new Date(Date.now() - 5 * 86_400_000).toISOString() }), profile()), false);
    assert.equal(alertWanted(match({ postedAt: new Date(Date.now() - 3 * 86_400_000).toISOString() }), profile()), true);
  });

  it('sends a job once, and not one the user already acted on', () => {
    assert.equal(alertWanted(match({ notifiedAt: now }), profile()), false);
    for (const userState of ['saved', 'hidden', 'applied', 'expired'] as const) assert.equal(alertWanted(match({ userState }), profile()), false);
  });

  it('sends nothing with alerts off, without a channel, or before they were ever switched on', () => {
    assert.equal(alertWanted(match(), profile({ notify: { telegram: false, minScore: 75, chatId: '-1001234567890' } })), false);
    // No channel of its own and none in Impostazioni
    assert.equal(alertWanted(match(), profile({ notify: { telegram: true, minScore: 75 } })), false);
    assert.equal(alertWanted(match(), profile({ id: 'never-on' })), false);
  });
});

describe('one match through the scorer (processMatch)', () => {
  let n = 0;
  /** A new job with a pending match for profile "p", and the match as the scorer's queue hands it out */
  const queued = (job: { source?: 'freehire' | 'linkedin'; title?: string; description?: string } = {}): PendingMatch => {
    const id = `t${++n}`;
    const { row } = upsertJob({
      source: job.source ?? 'freehire', sourceId: id, title: job.title ?? 'Segretario/a', company: `Studio ${id}`, location: 'Rho (MI)',
      description: job.description ?? 'Accoglienza, telefono e agenda in uno studio medico di Rho. '.repeat(8), url: `https://example.com/${id}`,
    });
    createMatch(row.id, 'p', 'segretario', null);
    return pending(row.id);
  };
  /** The match as it is now (after a deferral the queue would hand it out again later) */
  const pending = (jobId: string): PendingMatch => {
    const m = db.prepare('SELECT generation, attempts FROM matches WHERE job_id = ? AND profile_id = ?').get(jobId, 'p') as {
      generation: number; attempts: number;
    };
    return { job: db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) as unknown as JobRow, profileId: 'p', query: 'segretario', ...m };
  };
  const row = (jobId: string) => db.prepare('SELECT status, score, error, retry_after, attempts, filter_reason FROM matches WHERE job_id = ?')
    .get(jobId) as { status: string; score: number | null; error: string | null; retry_after: string | null; attempts: number; filter_reason: string | null };
  const score: Score = { score: 82, track: 'office', reasons: ['Ha già fatto accoglienza.'], redFlags: [], trust: 80, trustNotes: [], roles: ['Segretario/a'] };

  /** Fakes for the AI, the sources and the alerts, recording what they were asked */
  const fakes = (over: Partial<MatchDeps> = {}) => {
    const judged: string[] = [];
    const notified: string[] = [];
    const deps: MatchDeps = {
      getProfile: (id) => (id === 'p' ? profile() : undefined),
      source: () => undefined,
      judge: async (job) => {
        judged.push(job.id);
        return score;
      },
      notify: (jobId) => void notified.push(jobId),
      model: () => 'local-test-model',
      ...over,
    };
    return { deps, judged, notified };
  };
  const linkedin = (details: Source['details']): Source => ({
    id: 'linkedin', enabled: () => true, pollMinutes: () => 60, search: async () => [], details,
  });

  it('saves the score and hands the match to the alerts', async () => {
    const m = queued();
    const { deps, judged, notified } = fakes();
    assert.equal(await processMatch(m, deps), 'done');
    assert.equal(row(m.job.id).status, 'scored');
    assert.equal(row(m.job.id).score, 82);
    assert.equal(getMatch(m.job.id, 'p')?.reasons[0], 'Ha già fatto accoglienza.');
    assert.equal(getMatch(m.job.id, 'p')?.anonymous, false);
    assert.deepEqual(judged, [m.job.id]);
    assert.deepEqual(notified, [m.job.id]);
  });

  it('keeps the rules\' «Azienda non indicata» with the score', async () => {
    const m = queued();
    const { deps } = fakes({ judge: async () => ({ ...score, trust: 60, anonymous: true }) });
    assert.equal(await processMatch(m, deps), 'done');
    assert.equal(getMatch(m.job.id, 'p')?.anonymous, true);
  });

  it('drops a score computed while the profile changed (an older generation), and sends nothing', async () => {
    const m = queued();
    const { deps, notified } = fakes({
      judge: async (job) => {
        // The profile is saved while the AI is thinking: the match goes back in the queue
        requeueMatch(job.id, 'p');
        return score;
      },
    });
    assert.equal(await processMatch(m, deps), 'done');
    assert.equal(row(m.job.id).status, 'pending');
    assert.equal(row(m.job.id).score, null);
    assert.deepEqual(notified, []);
  });

  it('filters a job whose whole description reveals an excluded word, without asking the AI', async () => {
    const m = queued({ source: 'linkedin', description: 'Segreteria.' });
    const { deps, judged } = fakes({ source: () => linkedin(async () => 'Segreteria e vendita porta a porta, compenso a provvigioni.') });
    assert.equal(await processMatch(m, deps), 'done');
    assert.equal(row(m.job.id).status, 'filtered');
    assert.equal(row(m.job.id).filter_reason, 'Escluso: contiene «provvigion»');
    assert.deepEqual(judged, []);
  });

  it('judges and keeps the first 20,000 characters of a description without end', async () => {
    const m = queued({ source: 'linkedin', description: 'Segreteria.' });
    const { deps } = fakes({
      source: () => linkedin(async () => 'x'.repeat(100_000)),
      judge: async (job) => ({ ...score, reasons: [String(job.description?.length)] }),
    });
    assert.equal(await processMatch(m, deps), 'done');
    assert.equal(getMatch(m.job.id, 'p')?.reasons[0], '20001');
    assert.equal(pending(m.job.id).job.description, `${'x'.repeat(20_000)}…`);
  });

  it('puts a job back until its paused source can give the description, instead of judging the title', async () => {
    const m = queued({ source: 'linkedin', description: 'Segreteria.' });
    const until = Date.now() + 60 * 60_000;
    const { deps, judged } = fakes({ source: () => linkedin(async () => { throw new SourcePausedError(until); }) });
    assert.equal(await processMatch(m, deps), 'deferred');
    assert.equal(row(m.job.id).status, 'pending');
    assert.ok(Date.parse(row(m.job.id).retry_after!) >= until);
    assert.deepEqual(judged, []);
  });

  it('tries the description once more later, then judges the job on what it has', async () => {
    const m = queued({ source: 'linkedin', description: 'Segreteria.' });
    const { deps, judged } = fakes({ source: () => linkedin(async () => { throw new Error('HTTP 500'); }) });
    assert.equal(await processMatch(m, deps), 'deferred');
    assert.ok(Date.parse(row(m.job.id).retry_after!) > Date.now() + 25 * 60_000);
    assert.deepEqual(judged, []);
    assert.equal(await processMatch(pending(m.job.id), deps), 'done');
    assert.equal(row(m.job.id).status, 'scored');
    assert.deepEqual(judged, [m.job.id]);
  });

  it('retries in 5 minutes when the AI hiccups, and gives up at the third failure', async () => {
    const m = queued();
    const { deps, notified } = fakes({ judge: async () => { throw new LlmTransientError('LLM HTTP 503: loading model'); } });
    for (const attempt of [1, 2]) {
      assert.equal(await processMatch(pending(m.job.id), deps), 'done');
      const r = row(m.job.id);
      assert.equal(r.status, 'pending');
      assert.equal(r.attempts, attempt);
      assert.ok(Date.parse(r.retry_after!) > Date.now() + 4 * 60_000);
    }
    await processMatch(pending(m.job.id), deps);
    assert.equal(row(m.job.id).status, 'error');
    assert.match(row(m.job.id).error ?? '', /503/);
    assert.deepEqual(notified, []);
  });

  it('puts a job back without spending a try while the profile\'s AI on the internet waits for its key or for Anthropic', async () => {
    for (const err of [new CloudKeyError('Il credito Anthropic è finito'), new CloudBusyError('Claude non risponde ora')]) {
      const m = queued();
      const { deps, notified } = fakes({ judge: async () => { throw err; } });
      for (let i = 0; i < 4; i++) assert.equal(await processMatch(pending(m.job.id), deps), 'deferred');
      const r = row(m.job.id);
      assert.equal(r.status, 'pending');
      assert.equal(r.attempts, 0);
      assert.ok(Date.parse(r.retry_after!) > Date.now());
      assert.deepEqual(notified, []);
    }
  });

  it('spends a try when Anthropic refused the request itself, so a posting it never takes ends in an error', async () => {
    const m = queued();
    const { deps } = fakes({ judge: async () => { throw new CloudRequestError('Anthropic ha rifiutato la richiesta: troppo lunga'); } });
    for (const attempt of [1, 2]) {
      assert.equal(await processMatch(pending(m.job.id), deps), 'done');
      assert.equal(row(m.job.id).attempts, attempt);
    }
    await processMatch(pending(m.job.id), deps);
    assert.equal(row(m.job.id).status, 'error');
    assert.match(row(m.job.id).error ?? '', /rifiutato/);
  });

  it('gives up at once on an error that retrying won\'t fix, or a profile that is gone', async () => {
    const m = queued();
    await processMatch(m, fakes({ judge: async () => { throw new Error('LLM HTTP 400: bad request'); } }).deps);
    assert.equal(row(m.job.id).status, 'error');
    const orphan = queued();
    await processMatch(orphan, fakes({ getProfile: () => undefined }).deps);
    assert.equal(row(orphan.job.id).status, 'error');
    assert.match(row(orphan.job.id).error ?? '', /profilo p non trovato/);
  });
});
