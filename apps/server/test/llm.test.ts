import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { after, describe, it } from 'node:test';

// The database on a scratch folder, and no request ever leaves: fetch is replaced below
process.env.DATA_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
process.env.PRIVATE_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
const { config } = await import('../src/config.ts');
const { askJson, LlmQueue, llmIdle, retryRequest, scoreJob, withLlm } = await import('../src/scorer.ts');
import type { LlmRequest } from '../src/scorer.ts';
import type { JobRow } from '../src/db.ts';
import type { Profile } from '../src/types.ts';

const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
});

/** Fetch replaced by a fake llama-server: answers in order, each request waits for `gate` if given */
function fakeLlm(answers: { content?: string; finish?: string }[], gate?: Promise<void>) {
  const bodies: LlmRequest[] = [];
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    // Not Ollama: llama-server has no /api/version (llmServer.ts)
    if (String(url).endsWith('/api/version')) return new Response('', { status: 404 });
    assert.equal(String(url), 'http://127.0.0.1:8080/v1/chat/completions');
    bodies.push(JSON.parse(String(init?.body)) as LlmRequest);
    const answer = answers[bodies.length - 1] ?? answers.at(-1)!;
    if (gate) await gate;
    return new Response(JSON.stringify({ choices: [{ finish_reason: answer.finish ?? 'stop', message: { content: answer.content ?? '{}' } }] }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  return bodies;
}

const tick = () => new Promise((r) => setImmediate(r));

describe('the queue in front of the LLM', () => {
  it('serves the user first, then the scorer, then background work, each in order of arrival', async () => {
    const queue = new LlmQueue(() => 1);
    const order: string[] = [];
    const first = await queue.acquire('background');
    const waiting = (['background', 'scoring', 'user', 'scoring', 'user'] as const).map((p, i) =>
      queue.acquire(p).then((release) => {
        order.push(`${p}${i}`);
        release();
      }));
    await tick();
    assert.deepEqual(order, [], 'nobody starts while the slot is busy');
    assert.equal(queue.idle, false);
    first();
    await Promise.all(waiting);
    assert.deepEqual(order, ['user2', 'user4', 'scoring1', 'scoring3', 'background0']);
    assert.equal(queue.idle, true);
  });

  it('sends as many at a time as the server has slots, and frees a slot only once', async () => {
    const queue = new LlmQueue(() => 2);
    const a = await queue.acquire('background');
    const b = await queue.acquire('background');
    let third = false;
    const c = queue.acquire('user').then((release) => {
      third = true;
      return release;
    });
    await tick();
    assert.equal(third, false);
    a();
    a(); // a second call frees nothing more
    await tick();
    assert.equal(third, true);
    let fourth = false;
    void queue.acquire('user').then(() => {
      fourth = true;
    });
    await tick();
    assert.equal(fourth, false, 'b and c still hold both slots');
    b();
    (await c)();
  });

  it('sends a request only when its turn comes, the most urgent first', async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => {
      open = r;
    });
    const bodies = fakeLlm([{ content: '{"n":1}' }], gate);
    const schema = { type: 'object' };
    const running = askJson('s', 'background 1', 'x', schema);
    await tick();
    const queued = [
      askJson('s', 'background 2', 'x', schema),
      withLlm({ priority: 'scoring' }, () => askJson('s', 'scoring', 'x', schema)),
      withLlm({ priority: 'user' }, () => askJson('s', 'user', 'x', schema)),
    ];
    await tick();
    // One at a time: the others wait in the app, not in the server (their timeout hasn't started)
    assert.equal(bodies.length, 1);
    assert.equal(llmIdle(), false);
    open();
    await Promise.all([running, ...queued]);
    assert.deepEqual(bodies.map((b) => b.messages[1]!.content), ['background 1', 'user', 'scoring', 'background 2']);
    assert.equal(llmIdle(), true);
  });
});

describe('a slow AI', () => {
  it("has the time the app gives it, not only the 5 minutes of Node's own connections", async (t) => {
    globalThis.fetch = realFetch;
    const server = createServer((_req, res) => void setTimeout(() => res.end('{"choices":[{"message":{"content":"{\\"ok\\":true}"}}]}'), 1500));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    // Node's connections, allowed a tenth of a second here instead of 5 minutes
    await fetch('data:,');
    const name = [2, 1].map((n) => Symbol.for(`undici.globalDispatcher.${n}`)).find((n) => Reflect.has(globalThis, n))!;
    const own = Reflect.get(globalThis, name) as object;
    Reflect.set(globalThis, name, new (own.constructor as new (limits: object) => object)({ headersTimeout: 100 }));
    const { baseUrl } = config.llm;
    config.llm.baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    t.after(() => {
      Reflect.set(globalThis, name, own);
      config.llm.baseUrl = baseUrl;
      server.close();
    });
    assert.deepEqual(await askJson('s', 'u', 'ok', {}), { ok: true });
  });
});

describe('asking again after a bad answer', () => {
  const base: LlmRequest = {
    model: 'm', temperature: 0, seed: 7, max_tokens: 1600, messages: [{ role: 'user', content: 'x' }],
    chat_template_kwargs: { enable_thinking: false }, response_format: { type: 'json_schema', json_schema: { name: 'n', schema: {} } },
  };

  it('gives a cut-off answer more room, and a malformed one another seed and a little noise', () => {
    assert.deepEqual(retryRequest(base, true), { ...base, max_tokens: 2400 });
    assert.deepEqual(retryRequest(base, false), { ...base, seed: 8, temperature: 0.2 });
    // The prompt never changes
    assert.deepEqual(retryRequest(base, false).messages, base.messages);
  });

  it('does it in askJson too', async () => {
    const bodies = fakeLlm([{ content: '{"a":', finish: 'length' }, { content: '{"a":1}' }]);
    assert.deepEqual(await askJson('s', 'u', 'x', { type: 'object' }, 300), { a: 1 });
    assert.equal(bodies[1]!.max_tokens, 450);
    // llama-server gets the OpenAI request as it is: none of Ollama's fields (llmServer.ts)
    assert.deepEqual(Object.keys(bodies[0]!).sort(), ['chat_template_kwargs', 'max_tokens', 'messages', 'model', 'response_format', 'temperature']);
    const again = fakeLlm([{ content: 'not json' }, { content: '{"a":2}' }]);
    assert.deepEqual(await askJson('s', 'u', 'x', { type: 'object' }, 300), { a: 2 });
    assert.equal(again[0]!.temperature, 0);
    assert.equal(again[1]!.temperature, 0.2);
  });

  it('starts a later scoring attempt from another seed', async () => {
    const job = {
      id: 'j', source: 'freehire', source_id: 'j', title: 'Segretario/a', company: 'Rossi srl', location: 'Rho (MI)',
      description: 'Accoglienza e agenda', url: 'https://example.com/j', contract: null, salary: null, full_text: 1,
    } as unknown as JobRow;
    const profile = {
      id: 'p', name: 'Alex', location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 10, allowedPlaces: ['Rho'] },
      tracks: [{ id: 'office', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: [], shiftsOk: false,
      exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: false, minScore: 75 },
    } as unknown as Profile;
    const answer = { content: JSON.stringify({ roles: ['Segretario/a'], reasons: [], redFlags: [], score: 70, track: 'office', trustNotes: [], trust: 80 }) };
    const bodies = fakeLlm([answer]);
    await withLlm({ priority: 'scoring', attempt: 0 }, () => scoreJob(job, profile, 'check', 'distance', 'CV'));
    await withLlm({ priority: 'scoring', attempt: 2 }, () => scoreJob(job, profile, 'check', 'distance', 'CV'));
    assert.deepEqual(bodies.map((b) => b.seed), [7, 9]);

    // Shifts and weekends are stated either way: switched off is "not stated", not a no
    const asked = fakeLlm([answer]);
    await scoreJob(job, { ...profile, shiftsOk: true }, 'check', 'distance', 'CV');
    await scoreJob(job, profile, 'check', 'distance', 'CV');
    assert.match(asked[0]!.messages[1]!.content,
      /\nShifts and weekends: OK \(rotating, evening and weekend shifts are fine; night work means 22:00-06:00\)\n/);
    assert.match(asked[1]!.messages[1]!.content,
      /\nShifts and weekends: not stated \(only what Notes exclude is a problem; night work means 22:00-06:00\)\n/);
  });

  it('tells the AI how the job is done, as the card\'s tag does', async () => {
    const job = (r: Partial<JobRow>) => ({
      id: 'j', source: 'freehire', source_id: 'j', title: 'Customer care', company: 'Rossi srl', location: 'Rho (MI)',
      description: 'Assistenza clienti', url: 'https://example.com/j', contract: null, salary: null, full_text: 1, facts: null, ...r,
    }) as unknown as JobRow;
    const profile = {
      id: 'p', name: 'Alex', location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 10, allowedPlaces: ['Rho'], allowRemote: true },
      tracks: [{ id: 'office', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: [], shiftsOk: false,
      exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: false, minScore: 75 },
    } as unknown as Profile;
    const answer = { content: JSON.stringify({ roles: ['Customer care'], reasons: [], redFlags: [], score: 70, track: 'office', trustNotes: [], trust: 80 }) };
    const asked = fakeLlm([answer]);
    // The source lists it as remote; the posting says hybrid; nobody says
    await scoreJob(job({ location: 'Da remoto · Verona' }), profile, 'check', 'Distance: ~130 km.', 'CV');
    await scoreJob(job({ facts: JSON.stringify({ workMode: 'ibrido' }) }), profile, 'check', 'Distance: ~5 km.', 'CV');
    await scoreJob(job({}), profile, 'check', 'Distance: ~5 km.', 'CV');
    const posting = (i: number) => asked[i]!.messages[1]!.content.split('JOB POSTING\n')[1]!.split('\n<posting>')[0];
    // A remote job's distance is to the company's office: left out, it can't read as a commute
    assert.equal(posting(0), 'Work mode: fully remote (the job is done from home: no commute, wherever the company is).');
    assert.equal(posting(1), 'Work mode: hybrid (partly from home, partly at the office).\nDistance: ~5 km.');
    assert.equal(posting(2), 'Distance: ~5 km.');
    // Reasons speak for the fit; a gap is only a red flag
    assert.match(asked[0]!.messages[0]!.content, /Example red flag: "Manca la patente C richiesta"/);
    assert.match(asked[0]!.messages[0]!.content, /with no problem, leave it empty/);
  });
});
