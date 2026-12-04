import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { counterKey, getCompanyInfo, getJob, saveFacts, setSetting, upsertJob } from '../src/db.ts';
import { FACTS_VERSION } from '../src/facts.ts';
import { judgeMatch } from '../src/pipeline.ts';
import { updateSettings } from '../src/settings.ts';
import type { Profile, Score } from '../src/types.ts';

// Brave searches and the AI's «chi è» go only to the employers of postings that fit (#53): the scorer's step on
// the scratch database of test/setup.ts, with the AI, Wikipedia and Brave answered here. Nothing leaves this machine.

const profile = {
  id: 'p', name: 'Alex Rossi', location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 10, allowedPlaces: ['Rho'], allowRemote: true },
  tracks: [{ id: 'office', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: [], shiftsOk: false,
  exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: false, minScore: 75 },
} as unknown as Profile;

const answer = (s: Partial<Score>) => ({
  roles: ['Segretario/a'], reasons: ['Ha già fatto accoglienza.'], redFlags: [], score: 80, track: 'office', trustNotes: [], trust: 80, ...s,
});

/** What was asked: Brave's queries, the AI's summaries, and the scoring prompts (their COMPANY CHECK) */
let asked: { brave: string[]; about: number; scoring: string[]; wiki: number };
/** The AI's scores, one per scoring request in order (the last one repeats) */
let scores: Partial<Score>[];

const realFetch = globalThis.fetch;
before(() => {
  assert.equal(updateSettings({ braveKey: 'B'.repeat(30) }), undefined);
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    const u = new URL(String(url));
    if (u.hostname === 'api.search.brave.com') {
      asked.brave.push(u.searchParams.get('q') ?? '');
      const name = (u.searchParams.get('q') ?? '').match(/"([^"]+)"/)?.[1] ?? '';
      const results = [{ title: `${name} – Rho`, url: 'https://studio.example/', description: `${name}, studio di commercialisti a Rho dal 1990` }];
      return new Response(JSON.stringify({ web: { results } }), { status: 200 });
    }
    if (u.hostname.endsWith('wikipedia.org')) {
      asked.wiki++;
      return new Response(JSON.stringify({ query: { search: [] } }), { status: 200 });
    }
    // The app asks which AI server it is (llmServer.ts): llama-server, which has no such page
    if (u.pathname.endsWith('/api/version')) return new Response('', { status: 404 });
    if (u.pathname.endsWith('/chat/completions')) {
      const body = JSON.parse(String(init?.body)) as { response_format: { json_schema: { name: string } }; messages: { content: string }[] };
      let content: object;
      if (body.response_format.json_schema.name === 'company_about') {
        asked.about++;
        content = { about: 'Studio di commercialisti di Rho, attivo dal 1990.' };
      } else if (body.response_format.json_schema.name === 'job_score') {
        asked.scoring.push(body.messages[1]!.content);
        content = answer(scores[Math.min(asked.scoring.length, scores.length) - 1]!);
      } else {
        throw new Error(`unexpected AI request: ${body.response_format.json_schema.name}`);
      }
      return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }] }), { status: 200 });
    }
    throw new Error(`unexpected request: ${u.href}`);
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
});
beforeEach(() => {
  asked = { brave: [], about: 0, scoring: [], wiki: 0 };
});

let n = 0;
/** A stored job of `company` with its details already read */
function job(company: string, location = 'Rho (MI)') {
  const id = `b${++n}`;
  const { row } = upsertJob({
    source: 'freehire', sourceId: id, title: 'Segretario/a', company, location, url: `https://example.com/${id}`,
    description: 'Accoglienza dei clienti, telefono, agenda e archivio in uno studio professionale. '.repeat(6),
  });
  saveFacts(row.id, null, FACTS_VERSION);
  return getJob(row.id)!;
}

describe('Brave searches only for postings that fit', () => {
  it('scores a posting without a Brave search or a summary when it does not fit, or looks suspicious', async () => {
    scores = [{ score: 30 }];
    assert.equal((await judgeMatch(job('Studio Alfa'), profile)).score, 30);
    scores = [{ score: 80, trust: 30 }];
    assert.equal((await judgeMatch(job('Studio Omega'), profile)).trust, 30);
    assert.deepEqual([asked.brave, asked.about, asked.scoring.length], [[], 0, 2]);
    // What costs nothing is still read, and kept for the next postings
    assert.equal(asked.wiki, 2);
    assert.equal(getCompanyInfo('studio alfa|rho')?.about, undefined);
  });

  it('searches the employer of a fitting posting once, sums it up, and judges the posting again with it', async () => {
    scores = [{ score: 70 }, { score: 76 }];
    const s = await judgeMatch(job('Studio Beta'), profile);
    assert.deepEqual(asked.brave, ['"Studio Beta" Rho']);
    assert.equal(asked.about, 1);
    assert.equal(asked.scoring.length, 2);
    assert.doesNotMatch(asked.scoring[0]!, /Summary:/);
    assert.match(asked.scoring[1]!, /Summary: Studio di commercialisti di Rho, attivo dal 1990\./);
    assert.equal(s.score, 76);
    const info = getCompanyInfo('studio beta|rho');
    assert.equal(info?.about, 'Studio di commercialisti di Rho, attivo dal 1990.');
    assert.ok(info?.braveAt);
    // Brave's results are never stored
    assert.doesNotMatch(JSON.stringify(info), /studio\.example/);
  });

  it('judges the next posting of that employer with the summary at once, without another search', async () => {
    scores = [{ score: 80 }];
    await judgeMatch(job('Studio Beta'), profile);
    assert.deepEqual([asked.brave, asked.about, asked.scoring.length], [[], 0, 1]);
    assert.match(asked.scoring[0]!, /Summary: Studio di commercialisti di Rho/);
  });

  it('searches a remote job\'s employer by its name alone', async () => {
    scores = [{ score: 80 }];
    await judgeMatch(job('Studio Delta', 'Da remoto'), profile);
    assert.deepEqual(asked.brave, ['"Studio Delta"']);
  });

  it('spends no search once this week\'s share of the month is used up', async () => {
    const month = counterKey('braveMonth');
    setSetting(month, '900');
    try {
      scores = [{ score: 90 }];
      assert.equal((await judgeMatch(job('Studio Gamma'), profile)).score, 90);
      // Nothing else to sum up (no website, no Wikipedia page): judged once
      assert.deepEqual([asked.brave, asked.about, asked.scoring.length], [[], 0, 1]);
    } finally {
      setSetting(month, '0');
    }
  });
});
