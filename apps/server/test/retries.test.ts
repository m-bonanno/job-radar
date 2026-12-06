import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createMatch, db, requeueErrors, resetMatches, setSetting, setUserState, upsertJob } from '../src/db.ts';
import { CLAUDE_REFUSED, CLOUD_REFUSED } from '../src/aiErrors.ts';
import { alertRoom, alertSent, retryFailedScores } from '../src/pipeline.ts';

// The daily retry of failed scores and «Rivaluta» (#169), on the scratch database of test/setup.ts

const DAY = 86_400_000;
const profile = 'retry-p';

/** A posting first seen `daysAgo` days ago whose score failed with `error`, in the list `state` */
function failed(id: string, { daysAgo = 1, error = 'timeout', state = 'new' as 'new' | 'saved' | 'applied' | 'hidden' | 'expired' } = {}) {
  const { row } = upsertJob({ source: 'freehire', sourceId: id, title: 'Segretario/a', company: `Studio ${id}`, location: 'Rho', url: `https://example.com/${id}` });
  db.prepare('UPDATE jobs SET first_seen_at = ? WHERE id = ?').run(new Date(Date.now() - daysAgo * DAY).toISOString(), row.id);
  createMatch(row.id, profile, 'segretario', null);
  db.prepare(`UPDATE matches SET status = 'error', error = ?, attempts = 3 WHERE job_id = ? AND profile_id = ?`).run(error, row.id, profile);
  if (state !== 'new') setUserState(row.id, profile, state);
  return row.id;
}
const status = (jobId: string) =>
  (db.prepare('SELECT status FROM matches WHERE job_id = ? AND profile_id = ?').get(jobId, profile) as { status: string }).status;

describe('failed scores tried again (requeueErrors)', () => {
  it('only postings still to see or saved, found in the last 21 days, and never a refusal by the AI on the internet', () => {
    const fresh = failed('retry-fresh');
    const saved = failed('retry-saved', { state: 'saved' });
    const hidden = failed('retry-hidden', { state: 'hidden' });
    const expired = failed('retry-expired', { state: 'expired' });
    const applied = failed('retry-applied', { state: 'applied' });
    const old = failed('retry-old', { daysAgo: 30 });
    const refused = failed('retry-refused', { error: CLOUD_REFUSED });
    // As a refusal read when Claude was the only AI on the internet
    const refusedBefore = failed('retry-refused-claude', { error: CLAUDE_REFUSED });

    requeueErrors(Date.now(), [CLOUD_REFUSED, CLAUDE_REFUSED]);
    assert.equal(status(fresh), 'pending');
    assert.equal(status(saved), 'pending');
    for (const id of [hidden, expired, applied, old, refused, refusedBefore]) assert.equal(status(id), 'error', id);
    const row = db.prepare('SELECT error, attempts FROM matches WHERE job_id = ? AND profile_id = ?').get(fresh, profile);
    assert.deepEqual({ ...row as object }, { error: null, attempts: 0 });
  });
});

describe('the daily maintenance (retryFailedScores)', () => {
  it('tries the failed scores again once a day, not at every hourly check', () => {
    setSetting('scorer:retriedOn', '');
    const first = failed('retry-daily-1');
    // A morning (local time), so an hour later is still the same day
    const at = new Date(2026, 11, 5, 10, 0);
    assert.ok(retryFailedScores(at) >= 1);
    assert.equal(status(first), 'pending');

    // Failed again: the check an hour later leaves it for the next day
    db.prepare(`UPDATE matches SET status = 'error' WHERE job_id = ? AND profile_id = ?`).run(first, profile);
    assert.equal(retryFailedScores(new Date(at.getTime() + 3_600_000)), 0);
    assert.equal(status(first), 'error');

    assert.ok(retryFailedScores(new Date(at.getTime() + DAY)) >= 1);
    assert.equal(status(first), 'pending');
  });
});

describe('«Rivaluta» (resetMatches)', () => {
  it('re-queues the postings still to see and the saved ones, not the whole history', () => {
    const fresh = failed('rescore-fresh');
    const savedLongAgo = failed('rescore-saved', { state: 'saved', daysAgo: 40 });
    const old = failed('rescore-old', { daysAgo: 30 });
    const hidden = failed('rescore-hidden', { state: 'hidden' });
    const applied = failed('rescore-applied', { state: 'applied' });
    const expired = failed('rescore-expired', { state: 'expired' });

    assert.ok(resetMatches(profile) >= 2);
    assert.equal(status(fresh), 'pending');
    assert.equal(status(savedLongAgo), 'pending');
    for (const id of [old, hidden, applied, expired]) assert.equal(status(id), 'error', id);
  });
});

describe('the hourly cap on Telegram alerts', () => {
  it('counts each chat apart: a profile with its own channel does not wait for another\'s', () => {
    const at = Date.now();
    for (let i = 0; i < 10; i++) alertSent('chat-a', at);
    assert.equal(alertRoom('chat-a', at), false);
    assert.equal(alertRoom('chat-b', at), true);
    // An hour later the first chat has room again
    assert.equal(alertRoom('chat-a', at + 3_600_001), true);
  });
});
