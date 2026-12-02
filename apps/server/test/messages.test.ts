import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { digestMessage, jobKeyboard, jobMessage } from '../src/messages.ts';
import { followUpDue } from '../../../shared/rules.ts';
import type { Match, Profile } from '../../../shared/types.ts';

const match = (m: Partial<Match>): Match => ({
  jobId: 'freehire:0f8fad5b-d9cb-469f-a165-70867728950e', profileId: 'p', source: 'freehire', title: 'Segretario/a',
  company: 'Rossi & Figli srl', location: 'Rho', url: 'https://example.com/1', postedAt: null, salary: null, contract: null,
  firstSeenAt: '2026-11-21T10:00:00Z', status: 'scored', filterReason: null, score: 82, track: 'main',
  reasons: ['Anna ha già gestito un centralino'], redFlags: [], error: null, userState: 'new', application: null,
  notifiedAt: null, trust: 75, trustNotes: [], companyAddress: null, employer: 'Rossi & Figli srl', publisher: null, employerAbout: null, companyAbout: null, companySite: null, companyWiki: null, companyBraveAt: null, companyPostings: 1, telegramMessageId: null,
  retryAfter: null, roles: [], facts: null, pay: null, distanceKm: null, distancePrecise: false, workAddress: null,
  workSource: 'area', busMinutes: null, busApprox: false, partTime: false, excerpt: false, ...m,
});

const profile = (notify: Partial<Profile['notify']> = {}) => ({
  name: 'Anna Rossi', tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: [] }],
  notify: { telegram: true, minScore: 70, ...notify },
}) as unknown as Profile;

describe('jobKeyboard', () => {
  it('fits Telegram\'s 64-byte button data, with a long row number', () => {
    for (const state of ['new', 'saved', 'applied', 'hidden'] as const) {
      for (const row of jobKeyboard('9999999999:ab12cd', state).inline_keyboard.flat()) {
        assert.ok(Buffer.byteLength(row.callback_data) <= 64, row.callback_data);
        assert.match(row.callback_data, /^jr:[shani]:9999999999:ab12cd$/);
      }
    }
  });

  it('offers save, hide and applied for a new job, and undo once saved', () => {
    const labels = (s: Parameters<typeof jobKeyboard>[1]) => jobKeyboard('1:aaaaaa', s).inline_keyboard.flat().map((b) => b.callback_data.split(':')[1]);
    assert.deepEqual(labels('new'), ['s', 'h', 'a']);
    assert.deepEqual(labels('saved'), ['n', 'h', 'a']);
    assert.deepEqual(labels('hidden'), ['n']);
  });
});

describe('jobMessage', () => {
  it('escapes HTML and includes the AI reasons with the name', () => {
    const text = jobMessage(match({}), profile());
    assert.match(text, /Rossi &amp; Figli srl/);
    assert.match(text, /Molto adatto \(82\/100\)/);
    assert.match(text, /Anna ha già gestito un centralino/);
  });

  it('leaves out the reasons and the track in the brief version', () => {
    const text = jobMessage(match({}), profile({ brief: true }));
    assert.doesNotMatch(text, /Anna|centralino|Ufficio/);
    assert.match(text, /Segretario\/a/);
    assert.match(text, /href="https:\/\/example.com\/1"/);
  });
});

describe('digestMessage', () => {
  it('lists the best ten and counts the rest', () => {
    const jobs = Array.from({ length: 12 }, (_, i) => match({ jobId: String(i), title: `Lavoro ${i + 1}` }));
    const text = digestMessage(jobs, profile());
    assert.match(text, /^📬 <b>12 annunci nuovi<\/b>/);
    assert.match(text, /10\. <b>Lavoro 10<\/b>/);
    assert.doesNotMatch(text, /Lavoro 11/);
    assert.match(text, /altri 2 in Job Radar/);
    assert.ok(text.length < 4096);
  });
});

describe('followUpDue', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  const app = (at: string, stage: 'sent' | 'reply' = 'sent') => ({ at, stage, notes: '', remindedAt: null });
  it('is due after the given days without an answer', () => {
    assert.equal(followUpDue(app('2026-12-01T12:00:00Z'), 7, now), 9);
    assert.equal(followUpDue(app('2026-12-05T12:00:00Z'), 7, now), null);
  });
  it('is never due once they answered, or with reminders off', () => {
    assert.equal(followUpDue(app('2026-11-01T12:00:00Z', 'reply'), 7, now), null);
    assert.equal(followUpDue(app('2026-11-01T12:00:00Z'), 0, now), null);
  });
});
