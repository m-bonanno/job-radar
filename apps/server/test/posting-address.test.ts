import assert from 'node:assert/strict';
import { after, afterEach, it } from 'node:test';
import Anthropic from '@anthropic-ai/sdk';
import type { ClaudeClient } from '../src/claude.ts';

// The address a posting writes, read by the AI its profile chose: Claude, or the one on this computer. Both are fakes,
// on an invented map; nothing leaves.
const STREET = 'Via Prova 5, Borgonuovo';
const ANSWER = JSON.stringify({ found: true, address: STREET });
const [realFetch, realTimeout] = [globalThis.fetch, globalThis.setTimeout];
/** What each AI was asked */
const toClaude: string[] = [];
const toLocal: string[] = [];
/** What Claude does instead of giving the address, and what the map answers */
let claudeDoes: () => Error | object = () => ({});
const onMap = () => Response.json([{ lat: '45.01', lon: '9.1', display_name: '' }]);
let map = onMap;
afterEach(() => {
  toClaude.length = 0;
  claudeDoes = () => ({});
  map = onMap;
});
globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  const { hostname, pathname } = new URL(String(url));
  if (hostname === 'nominatim.openstreetmap.org') return map();
  if (!pathname.endsWith('/chat/completions')) return new Response('', { status: 404 });
  toLocal.push(String(init?.body));
  return Response.json({ choices: [{ finish_reason: 'stop', message: { content: ANSWER } }] });
}) as typeof fetch;
// The map's requests wait for their turn, seconds apart (geo.ts): not in here
globalThis.setTimeout = ((fn: () => void) => realTimeout(fn, 1)) as typeof setTimeout;
after(() => {
  globalThis.fetch = realFetch;
  globalThis.setTimeout = realTimeout;
});

const { claude } = await import('../src/claude.ts');
const { config } = await import('../src/config.ts');
const db = await import('../src/db.ts');
const { getProfile, saveProfile, validateProfile } = await import('../src/profiles.ts');
const { seal } = await import('../src/secretBox.ts');
const { resolveWorkplace, workplaceStep } = await import('../src/workplace.ts');

type Create = ClaudeClient['beta']['messages']['create'];
claude.client = () => ({
  beta: {
    messages: {
      create: async (request) => {
        toClaude.push(JSON.stringify(request));
        const does = claudeDoes();
        if (does instanceof Error) throw does;
        return {
          model: request.model, content: [{ type: 'text', text: ANSWER }], stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 40 }, ...does,
        } as unknown as Awaited<ReturnType<Create>>;
      },
    },
  },
  models: { retrieve: async () => ({}) },
});

function profile(id: string) {
  const p = validateProfile({
    id, name: 'Alex', location: { label: 'Borgovecchio', searchWhere: 'Borgovecchio', radiusKm: 20, allowedPlaces: ['Borgovecchio', 'Borgonuovo'], allowRemote: false },
    tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: [], shiftsOk: false,
    exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: false, minScore: 75 },
    home: { address: 'Via Casa 1, Borgovecchio', lat: 45, lon: 9 },
  }, id);
  if (typeof p === 'string') throw new Error(p);
  saveProfile(p);
}
profile('claude');
profile('here');
db.saveProfileAi('claude', 'anthropic', 'claude-haiku-5-5', { sealed: seal(`sk-ant-${'k'.repeat(32)}`), hint: '…kkkk' });
db.savePlace(db.normalize('Borgonuovo'), { lat: 45, lon: 9.1 });

/** A posting the profile's AI scored well; its page is on freehire, never read */
function posting(id: string, profileId: string, description = `Segretario/a in ${STREET}.`) {
  const { row } = db.upsertJob({ source: 'freehire', sourceId: id, title: 'Segretario/a', location: 'Borgonuovo', url: `https://freehire.me/${id}`, description });
  db.createMatch(row.id, profileId, 'segretario', null);
  db.db.prepare("UPDATE matches SET status = 'scored', score = 80 WHERE job_id = ?").run(row.id);
  return () => db.getWorkplaceRow(row.id, profileId)!;
}
type Row = ReturnType<typeof posting>;
const pass = () => workplaceStep([getProfile('claude')!]);
/** «Come arrivare», opened */
const open = (row: Row, id = 'claude') => resolveWorkplace(row(), getProfile(id)!, 'user');
const refusal = (status: number, type: string) => Anthropic.APIError.generate(status, { type: 'error', error: { type, message: type } }, type, new Headers());

it('with no AI on this computer, is read by the one on the internet the profile chose: once, and with nothing of the person', async () => {
  const row = posting('one', 'claude');
  await pass();
  assert.deepEqual([row().posting_address, row().distance_precise], [STREET, 1]);
  assert.equal(toClaude.length, 1);
  assert.match(toClaude[0]!, /Via Prova 5/);
  assert.doesNotMatch(toClaude[0]!, /Alex|Via Casa/);
  assert.equal(db.aiUsageOf('claude').calls, 1, 'counted with what the profile spends');
  await pass();
  assert.equal(toClaude.length, 1);
});

it("waits while that AI is at its month's limit, with the distance to the town meanwhile", async () => {
  db.addAiUsage('claude', 'claude-haiku-5-5', { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, 1);
  db.setOwnLimit('claude', 1);
  const row = posting('two', 'claude');
  await pass();
  assert.equal(toClaude.length, 0);
  assert.deepEqual([row().posting_checked_at, row().distance_km, row().distance_precise], [null, 7.9, 0]);
  assert.equal((await open(row))?.source, 'area');
  assert.equal(toClaude.length, 0);
  db.setOwnLimit('claude', null);
  await pass();
  assert.equal(toClaude.length, 1);
  assert.equal(row().posting_address, STREET);
});

it('costs nothing when the text names no street, or the map that would place it is off', async () => {
  const plain = posting('three', 'claude', 'Segretario/a a Borgonuovo, tempo pieno.');
  await pass();
  assert.notEqual(plain().posting_checked_at, null);
  const row = posting('four', 'claude');
  config.osm.enabled = false;
  try {
    await pass();
    await open(row);
  } finally {
    config.osm.enabled = true;
  }
  assert.equal(toClaude.length, 0);
  assert.equal(row().posting_checked_at, null, 'read once the map is back');
  await open(row);
  assert.equal(toClaude.length, 1);
});

const ONCE: [string, number, () => void][] = [
  ['Claude refuses', 1, () => { claudeDoes = () => ({ stop_reason: 'refusal', content: [] }); }],
  ['the answer is cut off, at the second try too', 2, () => { claudeDoes = () => ({ stop_reason: 'max_tokens' }); }],
  ['the address is not in the text', 1, () => {
    claudeDoes = () => ({ content: [{ type: 'text', text: ANSWER.replace('Prova 5', 'Prova 55') }] });
  }],
  ['the map has no such address', 1, () => { map = () => Response.json([]); }],
];
for (const [what, questions, happens] of ONCE) {
  it(`is not asked about again when ${what}`, async () => {
    const row = posting(what, 'claude');
    happens();
    for (const _ of [1, 2]) assert.equal((await open(row))?.source, 'area');
    assert.equal(toClaude.length, questions);
    assert.equal(row().posting_address, null);
  });
}

it('is paid for once, though the map is down after the answer or two need it at the same time', async () => {
  const row = posting('map-down', 'claude');
  const before = row();
  map = () => new Response('', { status: 503 });
  await pass();
  assert.equal(row().distance_precise, 0);
  map = onMap;
  assert.deepEqual([(await open(row))?.address, toClaude.length], [STREET, 1]);
  // A request that started before the answer was there
  assert.deepEqual([(await open(() => before))?.address, toClaude.length], [STREET, 1]);
  const both = posting('at-once', 'claude');
  assert.deepEqual((await Promise.all([open(both), open(both), pass()])).slice(0, 2).map((w) => w?.address), [STREET, STREET]);
  assert.equal(toClaude.length, 2);
});

it('waits for Claude to work again when it stops at the question', async () => {
  const row = posting('stopped', 'claude');
  claudeDoes = () => refusal(402, 'billing_error');
  for (const _ of [1, 2]) await pass();
  assert.deepEqual([toClaude.length, row().posting_checked_at], [1, null]);
  claudeDoes = () => ({});
  db.setProfileAiProblem('claude', null);
  await pass();
  assert.equal(row().posting_address, STREET);
});

it('is left to the next start when the request is refused, which may be about the account', async () => {
  const row = posting('refused', 'claude');
  claudeDoes = () => refusal(400, 'invalid_request_error');
  for (const _ of [1, 2]) {
    await pass();
    db.setProfileAiProblem('claude', null); // as after its half hour
  }
  assert.deepEqual([toClaude.length, row().posting_checked_at], [1, null]);
});

it('is read in the whole text that arrives after an excerpt without it', async () => {
  const row = posting('completed', 'claude', 'Segretario/a a Borgonuovo, tempo pieno.');
  await pass();
  assert.deepEqual([toClaude.length, row().posting_checked_at !== null], [0, true]);
  db.setFullText(row().job_id, `Segretario/a in ${STREET}.`);
  db.db.prepare("UPDATE matches SET status = 'scored' WHERE job_id = ?").run(row().job_id);
  await pass();
  assert.equal(row().posting_address, STREET);
});

it('in the background, is asked for good postings still to see, saved or applied, after the employers never looked up', async () => {
  const days = (row: Row, n: number) =>
    db.db.prepare('UPDATE jobs SET first_seen_at = ? WHERE id = ?').run(new Date(Date.now() - n * 86_400_000).toISOString(), row().job_id);
  const [low, old, saved, recent, employer, excerpt] = ['low', 'old', 'saved', 'recent', 'employer', 'excerpt'].map((id) => posting(id, 'claude')) as [
    Row, Row, Row, Row, Row, Row];
  const by = (row: Row, company: string, score: number) => {
    db.db.prepare('UPDATE jobs SET company = ? WHERE id = ?').run(company, row().job_id);
    db.db.prepare('UPDATE matches SET score = ? WHERE job_id = ?').run(score, row().job_id);
    db.setJobCompanyKey(row().job_id, `${db.normalize(company)}|borgonuovo`);
  };
  by(employer, 'Ditta Nuova', 60);
  db.db.prepare("UPDATE jobs SET source = 'jooble' WHERE id = ?").run(excerpt().job_id);
  db.db.prepare('UPDATE matches SET score = 55 WHERE job_id = ?').run(excerpt().job_id);
  // In the loop only for its employer, placed by an older release and no longer on the map
  by(low, 'Ditta Vecchia', 20);
  db.saveCompany({ key: 'ditta vecchia|borgonuovo', found: 1, osm_name: null, osm_type: null, address: null, lat: 45, lon: 9.1 }, 0);
  for (const row of [old, saved]) days(row, 30);
  db.setUserState(saved().job_id, 'claude', 'saved');
  const read = () => [employer, excerpt, recent].map((row) => row().posting_checked_at !== null);
  await pass();
  assert.deepEqual(read(), [true, false, false]);
  assert.ok([low, old, saved, recent].every((row) => row().distance_km === 7.9), 'the others have the distance to the town meanwhile');
  await pass();
  assert.deepEqual(read(), [true, true, false]);
  for (let i = 0; i < 5; i++) await pass();
  assert.equal(low().company_found, 0, 'looked up again');
  assert.deepEqual([low, old, saved, recent].map((row) => row().posting_address), [null, null, STREET, STREET]);
  assert.equal(toClaude.length, 4);
});

it('never sends half an emoji, where a long text is cut', async () => {
  for (const [i, start] of ['', '.'].entries()) await open(posting(`emoji-${i}`, 'claude', `${STREET}${start}${'😀'.repeat(7000)}`));
  assert.equal(toClaude.length, 2);
  // JSON writes one as an escape
  assert.ok(toClaude.every((request) => !/\\ud83d/.test(request)));
});

it('for «Come arrivare» too, each profile asks its own AI', async () => {
  config.llm.model = 'own-server'; // the AI on this computer, now there
  assert.equal((await open(posting('five', 'here'), 'here'))?.address, STREET);
  assert.deepEqual([toLocal.length, toClaude.length], [1, 0]);
  assert.equal((await open(posting('six', 'claude')))?.address, STREET);
  assert.deepEqual([toLocal.length, toClaude.length], [1, 1]);
});
