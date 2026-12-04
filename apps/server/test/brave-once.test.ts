import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { CompanyInfo } from '../../../shared/types.ts';
import { refreshCompanyInfo } from '../src/company.ts';
import { getCompanyInfo, getJob, saveCompanyInfo, saveFacts, upsertJob } from '../src/db.ts';
import { FACTS_VERSION } from '../src/facts.ts';
import { judgeMatch } from '../src/pipeline.ts';
import { updateSettings } from '../src/settings.ts';
import type { Profile } from '../src/types.ts';

// One Brave search per employer (#71): not again because the AI's summary failed, because the same company hires
// in another town, or because two lookups ran at the same moment. The scorer's step and the refresh from
// Impostazioni on the scratch database of test/setup.ts, with the AI, Wikipedia and Brave answered here.

const profile = {
  id: 'p', name: 'Alex Rossi', location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 10, allowedPlaces: ['Rho'], allowRemote: true },
  tracks: [{ id: 'office', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: [], shiftsOk: false,
  exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: false, minScore: 75 },
} as unknown as Profile;

const SUMMARY = 'Studio di commercialisti di Rho, attivo dal 1990.';

/** What was asked: Brave's queries, the AI's summary prompts, the scoring prompts */
let asked: { brave: string[]; about: string[]; scoring: string[] };
/** The AI can't sum up (it is loading, say); scoring still works */
let aboutFails = false;
/** While set, Brave answers only once it resolves */
let gate: Promise<void> | undefined;

const realFetch = globalThis.fetch;
before(() => {
  assert.equal(updateSettings({ braveKey: 'B'.repeat(30) }), undefined);
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    const u = new URL(String(url));
    if (u.hostname === 'api.search.brave.com') {
      const q = u.searchParams.get('q') ?? '';
      asked.brave.push(q);
      if (gate) await gate;
      const name = q.match(/"([^"]+)"/)?.[1] ?? '';
      const results = [{ title: `${name} – Rho`, url: 'https://studio.example/', description: `${name}, studio di commercialisti a Rho dal 1990` }];
      return new Response(JSON.stringify({ web: { results } }), { status: 200 });
    }
    if (u.hostname.endsWith('wikipedia.org')) return new Response(JSON.stringify({ query: { search: [] } }), { status: 200 });
    // The app asks which AI server it is (llmServer.ts): llama-server, which has no such page
    if (u.pathname.endsWith('/api/version')) return new Response('', { status: 404 });
    if (u.pathname.endsWith('/chat/completions')) {
      const body = JSON.parse(String(init?.body)) as { response_format: { json_schema: { name: string } }; messages: { content: string }[] };
      let content: object;
      if (body.response_format.json_schema.name === 'company_about') {
        asked.about.push(body.messages[1]!.content);
        if (aboutFails) return new Response('loading model', { status: 503 });
        content = { about: SUMMARY };
      } else if (body.response_format.json_schema.name === 'job_score') {
        asked.scoring.push(body.messages[1]!.content);
        content = { roles: ['Segretario/a'], reasons: ['Ha già fatto accoglienza.'], redFlags: [], score: 80, track: 'office', trustNotes: [], trust: 80 };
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
  asked = { brave: [], about: [], scoring: [] };
  aboutFails = false;
  gate = undefined;
});

let n = 0;
/** A stored job of `company` in Rho with its details already read */
function job(company: string) {
  const id = `o${++n}`;
  const { row } = upsertJob({
    source: 'freehire', sourceId: id, title: 'Segretario/a', company, location: 'Rho (MI)', url: `https://example.com/${id}`,
    description: 'Accoglienza dei clienti, telefono, agenda e archivio in uno studio professionale. '.repeat(6),
  });
  saveFacts(row.id, null, FACTS_VERSION);
  return getJob(row.id)!;
}

const now = () => new Date().toISOString();
const lastWeek = () => new Date(Date.now() - 7 * 86_400_000).toISOString();

/** Brave's results never reach the database */
const unstored = (info: CompanyInfo | undefined) => assert.doesNotMatch(JSON.stringify(info), /studio\.example|commercialisti a Rho/);

describe('a failed summary', () => {
  it('keeps the search, and the next posting sums up the results held in memory without searching again', async () => {
    aboutFails = true;
    await judgeMatch(job('Studio Kappa'), profile);
    assert.deepEqual(asked.brave, ['"Studio Kappa" Rho']);
    assert.equal(asked.about.length, 1);
    const failed = getCompanyInfo('studio kappa|rho');
    // Searched is searched, even without a summary
    assert.ok(failed?.braveAt);
    assert.equal(failed.summarized, false);
    assert.equal(failed.about, undefined);
    unstored(failed);

    // The AI is back: the next posting of that employer gets the summary from what Brave found then
    aboutFails = false;
    asked = { brave: [], about: [], scoring: [] };
    await judgeMatch(job('Studio Kappa'), profile);
    assert.deepEqual(asked.brave, []);
    assert.equal(asked.about.length, 1);
    assert.match(asked.about[0]!, /Studio Kappa, studio di commercialisti a Rho dal 1990/);
    const info = getCompanyInfo('studio kappa|rho');
    assert.equal(info?.about, SUMMARY);
    assert.equal(info.braveAt, failed.braveAt);
    unstored(info);
    // Judged again with the summary
    assert.equal(asked.scoring.length, 2);
    assert.match(asked.scoring[1]!, /Summary: Studio di commercialisti di Rho/);

    // Used once, then dropped: nothing left to search or sum up
    asked = { brave: [], about: [], scoring: [] };
    await judgeMatch(job('Studio Kappa'), profile);
    assert.deepEqual([asked.brave, asked.about.length, asked.scoring.length], [[], 0, 1]);
  });
});

describe('the same company in another town', () => {
  it('takes over the search and summary of a lookup with the same website domain', async () => {
    const twin: CompanyInfo = {
      checkedAt: now(), site: { url: 'https://www.rossilogistica.it/', title: 'Rossi Logistica' }, braveAt: lastWeek(),
      about: 'Azienda di trasporti e logistica, sedi in Lombardia.', summarized: true,
    };
    saveCompanyInfo('rossi logistica spa|milano', twin);
    saveCompanyInfo('rossi logistica|rho', { checkedAt: now(), site: { url: 'https://rossilogistica.it/', title: 'Rossi Logistica' } });
    await judgeMatch(job('Rossi Logistica'), profile);
    assert.deepEqual([asked.brave, asked.about.length], [[], 0]);
    const info = getCompanyInfo('rossi logistica|rho');
    assert.deepEqual([info?.braveAt, info?.about, info?.summarized], [twin.braveAt, twin.about, true]);
    assert.match(asked.scoring[1] ?? '', /Summary: Azienda di trasporti e logistica/);
  });

  it('takes over the search and summary of a lookup with the same Wikipedia page', async () => {
    const wiki = { title: 'Magazzini Aurora', extract: 'Magazzini Aurora è una catena di grandi magazzini italiana.', url: 'https://it.wikipedia.org/wiki/Magazzini_Aurora' };
    const twin: CompanyInfo = { checkedAt: now(), wiki, braveAt: lastWeek(), about: 'Catena italiana di grandi magazzini.', summarized: true };
    saveCompanyInfo('aurora spa|bergamo', twin);
    saveCompanyInfo('magazzini aurora|rho', { checkedAt: now(), wiki });
    await judgeMatch(job('Magazzini Aurora'), profile);
    assert.deepEqual([asked.brave, asked.about.length], [[], 0]);
    assert.equal(getCompanyInfo('magazzini aurora|rho')?.about, twin.about);
  });

  it('searches a namesake: the same name with another website, or with nothing but the name', async () => {
    saveCompanyInfo('studio ferri|milano', {
      checkedAt: now(), site: { url: 'https://www.ferri-commercialisti.it/' }, braveAt: lastWeek(), about: 'Commercialisti a Milano.', summarized: true,
    });
    saveCompanyInfo('studio ferri|rho', { checkedAt: now(), site: { url: 'https://www.studioferri.it/', title: 'Studio Ferri' } });
    await judgeMatch(job('Studio Ferri'), profile);
    assert.deepEqual(asked.brave, ['"Studio Ferri" Rho']);
    assert.equal(getCompanyInfo('studio ferri|rho')?.about, SUMMARY);

    asked.brave = [];
    saveCompanyInfo('bar centrale|milano', { checkedAt: now(), braveAt: lastWeek(), about: 'Bar in centro a Milano.', summarized: true });
    await judgeMatch(job('Bar Centrale'), profile);
    assert.deepEqual(asked.brave, ['"Bar Centrale" Rho']);
  });
});

describe('lookups at the same moment', () => {
  it('make one search when two postings of the same employer are scored at once', async () => {
    await Promise.all([judgeMatch(job('Studio Sigma'), profile), judgeMatch(job('Studio Sigma'), profile)]);
    assert.deepEqual(asked.brave, ['"Studio Sigma" Rho']);
    assert.equal(asked.about.length, 1);
    // Both judged again with the summary
    assert.equal(asked.scoring.filter((p) => /Summary: Studio di commercialisti di Rho/.test(p)).length, 2);
  });

  it('make one search when the refresh from Impostazioni asks while the scorer is searching', async () => {
    let open!: () => void;
    gate = new Promise((r) => (open = r));
    const scoring = judgeMatch(job('Studio Tau'), profile);
    while (!asked.brave.length) await new Promise((r) => setTimeout(r, 5));
    const refresh = refreshCompanyInfo(job('Studio Tau'), 'Rho', 'studio tau|rho');
    open();
    const [, result] = await Promise.all([scoring, refresh]);
    assert.deepEqual(asked.brave, ['"Studio Tau" Rho']);
    assert.equal(asked.about.length, 1);
    assert.equal(result?.after, SUMMARY);
  });
});

describe('the refresh from Impostazioni', () => {
  it('still searches an employer searched lately, and one that took over another town\'s search', async () => {
    assert.ok(getCompanyInfo('studio sigma|rho')?.braveAt);
    await refreshCompanyInfo(job('Studio Sigma'), 'Rho', 'studio sigma|rho');
    assert.deepEqual(asked.brave, ['"Studio Sigma" Rho']);
    assert.equal(asked.about.length, 1);

    await refreshCompanyInfo(job('Rossi Logistica'), 'Rho', 'rossi logistica|rho');
    assert.deepEqual(asked.brave, ['"Studio Sigma" Rho', '"Rossi Logistica" Rho']);
    assert.equal(getCompanyInfo('rossi logistica|rho')?.about, SUMMARY);
  });
});
