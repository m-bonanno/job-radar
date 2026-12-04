import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import type { Profile } from '../../../shared/types.ts';

// The comparing model (#104): rated postings turned into numbers in the background, the posting being scored asked as
// a question, and the examples of the taste question picked by what they say; by words without the model, or while it
// fails. The comparing model in Modello AI: apart from the AI's models, never chosen as the AI. A fake llama-server
// answers; its numbers count words of four kinds of job, so postings about the same kind of job point the same way.
process.env.PORT = '4317';
process.env.LLM_BASE_URL = 'http://127.0.0.1:8080/v1';
const modelsDir = mkdtempSync(join(tmpdir(), 'job-radar-models-'));
process.env.MODELS_DIR = modelsDir;

const KINDS = [
  /negozi|vendita al pubblico|cassa|commess|scaffal|punto vendita/g,
  /ufficio|segreter|contabil|fattur|amministra|agenda/g,
  /magazzin|muletto|carico|scarico/g,
  /call center|telefonic|telemarketing|outbound/g,
];
/** The fake model's numbers: how often each kind's words appear, plus a little of everything */
const numbers = (text: string) => KINDS.map((k) => (text.toLowerCase().match(k)?.length ?? 0) + 0.05);

/** What the fake embedder was sent, and whether it answers */
const sent: { model: string; input: string[] }[] = [];
let embedderUp = true;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  const u = String(url);
  if (u.endsWith('/api/version')) return new Response('', { status: 404 });
  if (u === 'http://127.0.0.1:8080/v1/embeddings') {
    const body = JSON.parse(String(init?.body)) as { model: string; input: string[] };
    sent.push(body);
    if (!embedderUp) return new Response('loading', { status: 503 });
    // Out of order, as the index says: the app sorts them
    const data = body.input.map((t, index) => ({ index, embedding: numbers(t) })).reverse();
    return new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  throw new Error(`no network in tests: ${u}`);
}) as typeof fetch;

const { buildApp } = await import('../src/app.ts');
const { createMatch, db, MEANING_MIN, upsertJob } = await import('../src/db.ts');
const { askingText, embed, embedRatings, postingText } = await import('../src/embeddings.ts');
const { COMPARER, comparerId, currentModel, modelsState, removeModel, selectModel } = await import('../src/models.ts');
const { getProfile } = await import('../src/profiles.ts');
const { tasteFor, tasteView } = await import('../src/taste.ts');
const { fromBlob, normalized, similarity, toBlob } = await import('../src/vectors.ts');

const app = await buildApp();
after(async () => {
  await app.close();
  globalThis.fetch = realFetch;
  rmSync(modelsDir, { recursive: true, force: true });
});

const call = (method: 'GET' | 'PUT' | 'POST', url: string, body?: unknown) => app.inject({
  method, url, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' }, ...(body !== undefined && { payload: body as object }),
});
const comparerFile = join(modelsDir, `${COMPARER.id}.gguf`);

/** A scored posting for the profile */
function posting(profileId: string, id: string, title: string, description: string) {
  const { row } = upsertJob({
    source: 'freehire', sourceId: id, title, company: `Azienda ${id}`, location: 'Rho (MI)', url: `https://example.com/${id}`, description,
  });
  createMatch(row.id, profileId, 'commesso', null);
  db.prepare(`UPDATE matches SET status = 'scored', score = 60, fit_score = 60, trust = 70, roles = '[]' WHERE job_id = ? AND profile_id = ?`)
    .run(row.id, profileId);
  return row.id;
}

async function waitFor(done: () => boolean, ms = 2000) {
  for (let t = 0; t < ms && !done(); t += 10) await new Promise((r) => setTimeout(r, 10));
  assert.ok(done(), 'waited too long');
}

const vectors = (profileId: string) => db.prepare('SELECT title, vector_model FROM ratings WHERE profile_id = ? AND vector IS NOT NULL ORDER BY title')
  .all(profileId) as { title: string; vector_model: string }[];

describe('numbers for postings', () => {
  it('are kept as float32 bytes of length 1, and compared by their angle', () => {
    const a = normalized(Float32Array.from([3, 4]));
    assert.deepEqual([...a], [0.6000000238418579, 0.800000011920929]);
    assert.deepEqual([...fromBlob(toBlob(a))], [...a]);
    assert.ok(Math.abs(similarity(a, a) - 1) < 1e-6);
    assert.equal(similarity(normalized(Float32Array.from([1, 0])), normalized(Float32Array.from([0, 2]))), 0);
    assert.deepEqual([...normalized(new Float32Array(2))], [0, 0]);
  });

  it('read a posting\'s title, employer, town and the start of its description; the posting scored as a question', () => {
    const text = postingText({ title: ' Commesso/a ', employer: 'Negozio Blu', town: null, description: `Vendita\n\n${'x'.repeat(2000)}` });
    assert.equal(text.split('\n')[0], 'Commesso/a · Negozio Blu');
    assert.equal(text.split('\n')[1]!.length, 1000);
    assert.equal(postingText({ title: 'Magazziniere', employer: null, town: 'Rho', description: null }), 'Magazziniere · Rho');
    assert.match(askingText({ title: 'Magazziniere', employer: null, town: null, description: null }), /^Instruct: .+\nQuery: Magazziniere$/);
  });

  it('come from the server\'s /embeddings, in the order sent, and say so when it fails', async () => {
    const [a, b] = await embed(['cassa e scaffali', 'carico e scarico']);
    assert.ok(similarity(a!, b!) < 0.1);
    assert.equal(sent.at(-1)?.model, COMPARER.id);
    embedderUp = false;
    await assert.rejects(embed(['x']), /HTTP 503/);
    embedderUp = true;
    sent.length = 0;
  });
});

describe('the comparing model in Modello AI', () => {
  it('is offered apart from the AI\'s models, and never becomes the AI, even as the only file', async () => {
    writeFileSync(comparerFile, '');
    const state = await modelsState();
    assert.deepEqual(state.comparer, {
      id: COMPARER.id, label: COMPARER.label, description: COMPARER.description, sizeGb: 0.6, installed: true,
    });
    assert.ok(!state.models.some((m) => m.id === COMPARER.id), 'not among the AI\'s models');
    assert.equal(state.current, null);
    assert.notEqual(currentModel(), COMPARER.id);
    assert.equal(await selectModel(COMPARER.id), 'Questo modello serve solo a confrontare gli annunci: non può valutarli');
    // Deleted like any other model, and downloaded again
    assert.equal(await removeModel(COMPARER.id), undefined);
    assert.equal((await modelsState()).comparer?.installed, false);
    writeFileSync(comparerFile, '');
  });
});

describe('the examples of the taste question', () => {
  let profile: Profile;
  let scored: string;

  it('are rated postings turned into numbers in the background, the posting\'s description read while it is here', async () => {
    profile = (await call('POST', '/api/profiles', { name: 'Alex Prova', town: 'Rho', queries: ['commesso'] })).json<Profile>();
    const rate = async (id: string, stars: number) => assert.equal((await call('PUT', `/api/matches/${profile.id}/${id}/rating`, { stars })).statusCode, 200);
    await rate(posting(profile.id, 'phone', 'Addetto/a vendite telefoniche', 'Call center outbound: contratti luce e gas al telefono.'), 1);
    await rate(posting(profile.id, 'shop', 'Commessa', 'Negozio di abbigliamento: cassa, scaffali, clienti.'), 5);
    await rate(posting(profile.id, 'office', 'Impiegato/a contabile', 'In ufficio: fatture e prima nota.'), 4);
    await waitFor(() => vectors(profile.id).length === 3);
    assert.deepEqual(vectors(profile.id).map((v) => v.vector_model), [COMPARER.id, COMPARER.id, COMPARER.id]);
    assert.ok(sent.flatMap((s) => s.input).some((t) => t.startsWith('Commessa · Azienda shop · Rho\nNegozio di abbigliamento')));
    assert.ok(!sent.flatMap((s) => s.input).some((t) => t.startsWith('Instruct:')), 'read as they are, not as questions');
    assert.equal(await embedRatings(profile.id), 0, 'once');
  });

  it('are the rated postings that say the same, even in other words; by words they would be the wrong ones', async () => {
    scored = posting(profile.id, 'new', 'Addetto/a vendite punto vendita', 'Assistenza ai clienti in negozio e cassa.');
    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(scored) as never;
    sent.length = 0;
    const taste = await tasteFor(getProfile(profile.id)!, job);
    assert.deepEqual(taste?.examples.map((e) => e.title), ['Commessa'], 'the call center shares «vendite», not the job');
    assert.match(sent[0]!.input[0]!, /^Instruct: .+\nQuery: Addetto\/a vendite punto vendita · Azienda new · Rho\nAssistenza/);
    assert.equal(tasteView(profile.id).examplesBy, 'meaning');
    assert.ok(MEANING_MIN > 0.1 && MEANING_MIN < 0.9);
  });

  it('put after those that say the same the rated postings without numbers from this model, compared by words', async () => {
    db.prepare(`UPDATE ratings SET vector_model = 'old-model' WHERE profile_id = ? AND title = 'Addetto/a vendite telefoniche'`).run(profile.id);
    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(scored) as never;
    const taste = await tasteFor(getProfile(profile.id)!, job);
    assert.deepEqual(taste?.examples.map((e) => e.title), ['Commessa', 'Addetto/a vendite telefoniche']);
  });

  it('are compared by words while the comparing model fails, which is left alone for a while', async () => {
    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(scored) as never;
    embedderUp = false;
    const taste = await tasteFor(getProfile(profile.id)!, job);
    embedderUp = true;
    assert.deepEqual(taste?.examples.map((e) => e.title), ['Addetto/a vendite telefoniche'], 'the only one sharing a word');
    sent.length = 0;
    assert.equal(await embedRatings(profile.id), 0, 'the call center still waits for its numbers');
    assert.equal(sent.length, 0, 'not asked again so soon');
  });

  it('are compared by words without the comparing model, and Profilo says so', async () => {
    rmSync(comparerFile);
    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(scored) as never;
    sent.length = 0;
    assert.deepEqual((await tasteFor(getProfile(profile.id)!, job))?.examples.map((e) => e.title), ['Addetto/a vendite telefoniche']);
    assert.equal(sent.length, 0);
    assert.equal(tasteView(profile.id).examplesBy, 'words');
    assert.equal(comparerId(), COMPARER.id);
  });
});
