import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import Anthropic from '@anthropic-ai/sdk';
import type { HouseholdAi, ProfileAi } from '../../../shared/cloudAi.ts';
import { costOf, monthlyEstimate } from '../../../shared/cloudAi.ts';
import type { Profile, Status } from '../../../shared/types.ts';

// The AI on the internet a profile can choose (#17): the sealed key, the requests Claude gets, its errors, the
// routes of «Quale AI usa», and the profile's work going to it. Claude is always a fake: no request leaves the
// test, and nothing here spends money. Invented names and keys only.
process.env.PORT = '4317';
process.env.AUTH_MODE = 'none';
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown) => {
  throw new Error(`no network in tests: ${String(url)}`);
}) as typeof fetch;

const { config } = await import('../src/config.ts');
const { open, seal } = await import('../src/secretBox.ts');
const { askClaude, claude, claudeError, claudeRequest, claudeSchema } = await import('../src/claude.ts');
type ClaudeClient = import('../src/claude.ts').ClaudeClient;
const { CloudBusyError, CloudChangedError, CloudKeyError, CloudRequestError, LlmTransientError } = await import('../src/aiErrors.ts');
const { BUSY_PAUSE_MS, cloudReady, cloudRoute, KEY_PAUSE_MS } = await import('../src/cloudAi.ts');
const { aiNotReady, askJson, scoreJob, withLlm, withProfileLlm } = await import('../src/scorer.ts');
const { aiSpendProblems, spendLevel, spendMessage } = await import('../src/aiSpend.ts');
const db = await import('../src/db.ts');
const { getProfile } = await import('../src/profiles.ts');
const { buildApp } = await import('../src/app.ts');
const app = await buildApp();
await app.ready();
/** A request from this computer */
const local = (opts: { method: 'GET' | 'POST' | 'PUT' | 'DELETE'; url: string; payload?: object }) =>
  app.inject({ ...opts, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' } });
after(async () => {
  await app.close();
  globalThis.fetch = realFetch;
});

const KEY = `sk-ant-api03-${'k'.repeat(40)}Wxyz`;
const OTHER_KEY = `sk-ant-api03-${'o'.repeat(40)}Abcd`;
const headers = new Headers();
const authError = () => new Anthropic.AuthenticationError(401, { type: 'error' }, 'invalid x-api-key', headers);
/** An error as the API sends it: { type: 'error', error: { type, message, details? } } */
type ErrorClass<E> = new (status: number, body: object, message: string, h: Headers) => E;
const apiError = <E extends Error>(make: { prototype: E }, status: number, type: string, code?: string): E =>
  new (make as unknown as ErrorClass<E>)(status, { type: 'error', error: { type, message: type, ...(code && { details: { error_code: code } }) } }, type, headers);

type Params = Parameters<ClaudeClient['beta']['messages']['create']>[0];
type Reply = Awaited<ReturnType<ClaudeClient['beta']['messages']['create']>>;

/** A fake Claude: records the requests and the keys, answers with `answer` (or throws it) */
function fakeClaude(answer: (p: Params) => Partial<Reply> | Error | Promise<Partial<Reply> | Error> = () => ({})) {
  const seen = { requests: [] as Params[], keys: [] as string[], checked: [] as string[] };
  let checkWith: Error | undefined;
  const client = (key: string): ClaudeClient => ({
    beta: {
      messages: {
        create: async (p) => {
          seen.keys.push(key);
          seen.requests.push(p);
          const a = await answer(p);
          if (a instanceof Error) throw a;
          return {
            model: p.model, content: [{ type: 'text', text: '{"ok":true}' }], stop_reason: 'end_turn',
            usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 4000, cache_creation_input_tokens: 0 },
            ...a,
          } as unknown as Reply;
        },
      },
    },
    models: {
      retrieve: async (model) => {
        seen.checked.push(`${key.slice(-4)}:${model}`);
        if (checkWith) throw checkWith;
        return { id: model };
      },
    },
  });
  claude.client = client;
  return { seen, failCheck: (e: Error | undefined) => void (checkWith = e) };
}

describe('the sealed key', () => {
  it('opens to the same key, looks different every time, and never contains it', () => {
    const a = seal(KEY);
    const b = seal(KEY);
    assert.notEqual(a, b);
    assert.ok(!a.includes(KEY) && !a.includes('Wxyz'));
    assert.equal(open(a), KEY);
  });

  it('does not open when changed, nor without this computer\'s key file', () => {
    const sealed = seal(KEY);
    const parts = sealed.split('.');
    parts[3] = Buffer.from('altro testo').toString('base64url');
    assert.equal(open(parts.join('.')), undefined);
    assert.equal(open('v1.x.y'), undefined);
    const file = resolve(config.privateDir, '.secret-box.key');
    assert.ok(existsSync(file));
    assert.ok(!readFileSync(file, 'utf8').includes(KEY));
    renameSync(file, `${file}.away`);
    try {
      assert.equal(open(sealed), undefined);
    } finally {
      renameSync(`${file}.away`, file);
    }
    assert.equal(open(sealed), KEY);
  });

  it('never replaces a damaged key file: the keys sealed with it would be lost for good', () => {
    const file = resolve(config.privateDir, '.secret-box.key');
    const good = readFileSync(file, 'utf8');
    const sealed = seal(KEY);
    writeFileSync(file, 'rotto');
    try {
      assert.throws(() => seal(OTHER_KEY), /damaged/);
      assert.equal(readFileSync(file, 'utf8'), 'rotto');
      assert.equal(open(sealed), undefined);
    } finally {
      writeFileSync(file, good);
    }
    assert.equal(open(sealed), KEY);
  });
});

describe('what Claude is asked', () => {
  const schema = {
    type: 'object',
    properties: {
      roles: { type: 'array', items: { type: 'string', enum: ['A', 'B'] }, minItems: 1, maxItems: 3 },
      note: { type: 'string', maxLength: 220 },
      score: { type: 'integer', minimum: 0, maximum: 100 },
      inner: { type: 'object', properties: { x: { type: 'number' } }, required: ['x'] },
    },
    required: ['roles', 'note', 'score'],
  };

  it('a schema it takes: objects closed, no limits on numbers, lengths or items; enums and required kept', () => {
    assert.deepEqual(claudeSchema(schema), {
      type: 'object',
      properties: {
        roles: { type: 'array', items: { type: 'string', enum: ['A', 'B'] } },
        note: { type: 'string' },
        score: { type: 'integer' },
        inner: { type: 'object', properties: { x: { type: 'number' } }, required: ['x'], additionalProperties: false },
      },
      required: ['roles', 'note', 'score'],
      additionalProperties: false,
    });
  });

  it('caches the instructions and the part of the message that stays the same for a profile', () => {
    const r = claudeRequest({ model: 'claude-haiku-5-5', system: 'Istruzioni', user: 'PROFILO E CVANNUNCIO', cachePrefix: 'PROFILO E CV'.length, schema, maxTokens: 300 });
    assert.deepEqual(r.system, [{ type: 'text', text: 'Istruzioni', cache_control: { type: 'ephemeral' } }]);
    assert.deepEqual(r.messages, [{
      role: 'user',
      content: [{ type: 'text', text: 'PROFILO E CV', cache_control: { type: 'ephemeral' } }, { type: 'text', text: 'ANNUNCIO' }],
    }]);
    const plain = claudeRequest({ model: 'claude-haiku-5-5', system: 'Istruzioni', user: 'Solo testo', schema, maxTokens: 300 });
    assert.equal(plain.messages[0]!.content, 'Solo testo');
  });

  it('asks each model without a reasoning pass where it can, and never with sampling settings', () => {
    const ask = (model: string) => claudeRequest({ model, system: 's', user: 'u', schema, maxTokens: 300 });
    const opus = ask('claude-opus-5-5');
    assert.equal(opus.max_tokens, 4300);
    assert.equal(opus.output_config?.effort, 'low');
    assert.equal(opus.thinking, undefined);
    assert.equal(opus.fallbacks, 'default');
    assert.deepEqual(opus.betas, ['server-side-fallback-2026-07-01']);
    assert.deepEqual(ask('claude-sonnet-5-5').thinking, { type: 'between_tools' });
    const haiku = ask('claude-haiku-5-5');
    assert.deepEqual(haiku.thinking, { type: 'disabled' });
    assert.equal(haiku.max_tokens, 300);
    assert.equal(haiku.fallbacks, undefined, 'Haiku has no server-side fallback');
    for (const r of [opus, haiku]) {
      assert.ok(!('temperature' in r) && !('top_p' in r) && !('seed' in r));
      assert.equal(r.output_config?.format?.type, 'json_schema');
    }
  });
});

describe('what comes back from Claude', () => {
  const q = { model: 'claude-haiku-5-5', system: 's', user: 'u', schema: { type: 'object' }, maxTokens: 300 };

  it('the text and the tokens, a cut-off answer, a refusal', async () => {
    const { seen } = fakeClaude();
    const client = claude.client(KEY);
    const tokens = { input: 100, output: 20, cacheRead: 4000, cacheWrite: 0 };
    assert.deepEqual(await askClaude(client, q), {
      text: '{"ok":true}', truncated: false, refused: false, tokens, attempts: [{ model: 'claude-haiku-5-5', tokens }],
    });
    assert.equal(seen.requests.length, 1);
    fakeClaude(() => ({ stop_reason: 'max_tokens' }));
    assert.equal((await askClaude(claude.client(KEY), q)).truncated, true);
    fakeClaude(() => ({ stop_reason: 'refusal', content: [] }));
    assert.equal((await askClaude(claude.client(KEY), q)).refused, true);
  });

  it('after a fallback, each attempt with its model, all the tokens together', async () => {
    const tokens = (input: number) => ({ input_tokens: input, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
    fakeClaude(() => ({
      model: 'claude-opus-4-8',
      usage: { ...tokens(50), iterations: [{ type: 'message', model: 'claude-opus-5-5', ...tokens(40) }, { type: 'fallback_message', model: 'claude-opus-4-8', ...tokens(50) }] },
    } as unknown as Partial<Reply>));
    const answer = await askClaude(claude.client(KEY), { ...q, model: 'claude-opus-5-5' });
    assert.deepEqual(answer.attempts.map((a) => [a.model, a.tokens.input]), [['claude-opus-5-5', 40], ['claude-opus-4-8', 50]]);
    assert.deepEqual(answer.tokens, { input: 90, output: 20, cacheRead: 0, cacheWrite: 0 });
  });

  it('errors: the key, the credit and the spending limit pause the profile; a refused request too, spending a try', () => {
    assert.ok(claudeError(authError()) instanceof CloudKeyError);
    assert.ok(claudeError(apiError(Anthropic.PaymentRequiredError, 402, 'billing_error')) instanceof CloudKeyError);
    assert.ok(claudeError(apiError(Anthropic.BadRequestError, 400, 'billing_error')) instanceof CloudKeyError, 'a 400 about the credit');
    assert.ok(claudeError(apiError(Anthropic.NotFoundError, 404, 'not_found_error')) instanceof CloudKeyError);
    const limit = claudeError(apiError(Anthropic.RateLimitError, 429, 'rate_limit_error', 'enforced_spend_limit_reached'));
    assert.ok(limit instanceof CloudKeyError);
    assert.match(limit.message, /limite di spesa/);
    const refused = claudeError(apiError(Anthropic.BadRequestError, 400, 'invalid_request_error'));
    assert.ok(refused instanceof CloudRequestError && !(refused instanceof CloudKeyError));
    assert.match(refused.message, /^Anthropic ha rifiutato la richiesta: invalid_request_error/);
  });

  it('errors: busy, overloaded and offline make the profile wait a little; others are final', () => {
    for (const passing of [apiError(Anthropic.RateLimitError, 429, 'rate_limit_error'), apiError(Anthropic.InternalServerError, 529, 'overloaded_error'),
      new Anthropic.APIConnectionError({ message: 'offline' })]) {
      const e = claudeError(passing);
      assert.ok(e instanceof CloudBusyError, passing.message);
    }
    const final = claudeError(new Error('something else'));
    assert.ok(!(final instanceof LlmTransientError));
  });
});

describe('«Quale AI usa» in Profilo', async () => {
  const created = await local({ method: 'POST', url: '/api/profiles', payload: { name: 'Alex Prova', town: 'Borgo di Prova', queries: ['segretario'] } });
  const id = created.json<Profile>().id;
  const ai = (method: 'GET' | 'PUT' | 'DELETE', payload?: object) => local({ method, url: `/api/profiles/${id}/ai`, ...(payload && { payload }) });

  it('starts with the AI on this computer', async () => {
    const r = await ai('GET');
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.json<ProfileAi>(), { cloud: null, household: [], usage: { month: { calls: 0, cost: 0 }, total: { calls: 0, cost: 0 } } });
  });

  it('refuses a model not in the list, a missing key and one that does not look like Anthropic\'s', async () => {
    fakeClaude();
    assert.equal((await ai('PUT', { provider: 'anthropic', model: 'gpt-5', key: KEY })).statusCode, 400);
    assert.match((await ai('PUT', { provider: 'anthropic', model: 'claude-haiku-5-5' })).json<{ error: string }>().error, /Incolla la chiave/);
    assert.match((await ai('PUT', { provider: 'anthropic', model: 'claude-haiku-5-5', key: 'abc123' })).json<{ error: string }>().error, /sk-ant-/);
  });

  it('checks the key with Anthropic first, and says why it was not accepted', async () => {
    const { seen, failCheck } = fakeClaude();
    failCheck(authError());
    const r = await ai('PUT', { provider: 'anthropic', model: 'claude-haiku-5-5', key: KEY });
    assert.equal(r.statusCode, 400);
    assert.match(r.json<{ error: string }>().error, /non accetta la chiave/);
    assert.deepEqual(seen.checked, ['Wxyz:claude-haiku-5-5']);
    assert.equal(db.profileAiRow(id), undefined);
  });

  it('keeps the key sealed and shows only its last characters', async () => {
    fakeClaude();
    const r = await ai('PUT', { provider: 'anthropic', model: 'claude-haiku-5-5', key: `  ${KEY}  ` });
    assert.equal(r.statusCode, 200);
    assert.ok(!r.body.includes(KEY));
    assert.deepEqual(r.json<ProfileAi>().cloud, { provider: 'anthropic', model: 'claude-haiku-5-5', keyFrom: 'own', keyHint: '…Wxyz', problem: null, limit: { monthly: null, from: 'own', reached: false }, balance: null });
    const row = db.profileAiRow(id)!;
    assert.ok(!row.key_sealed.includes(KEY));
    assert.equal(open(row.key_sealed), KEY);
    assert.ok(!(await ai('GET')).body.includes(KEY));
  });

  it('changes the model with the saved key, and the key with a new one', async () => {
    const { seen } = fakeClaude();
    assert.equal((await ai('PUT', { provider: 'anthropic', model: 'claude-opus-5-5' })).json<ProfileAi>().cloud?.model, 'claude-opus-5-5');
    assert.deepEqual(seen.checked, ['Wxyz:claude-opus-5-5']);
    const r = await ai('PUT', { provider: 'anthropic', model: 'claude-opus-5-5', key: OTHER_KEY });
    assert.equal(r.json<ProfileAi>().cloud?.keyHint, '…Abcd');
    // Back to Haiku with Alex's first key, for what follows
    await ai('PUT', { provider: 'anthropic', model: 'claude-haiku-5-5', key: KEY });
  });

  it('sends the profile\'s work to Claude, the details read for it too, and counts the calls', async () => {
    const { seen } = fakeClaude();
    const answer = await withProfileLlm(id, { priority: 'user' }, () => askJson<{ ok: boolean }>('Istruzioni', 'Domanda', 'prova', { type: 'object' }));
    assert.deepEqual(answer, { ok: true });
    // A call made inside, without a profile of its own (the posting's details, the workplace), goes there too
    await withProfileLlm(id, { priority: 'scoring' }, () => withLlm({ priority: 'background' }, () => askJson('s', 'u', 'x', { type: 'object' })));
    assert.equal(seen.requests.length, 2);
    assert.deepEqual(seen.keys, [KEY, KEY]);
    const usage = (await ai('GET')).json<ProfileAi>().usage;
    assert.equal(usage.total.calls, 2);
    assert.equal(usage.total.cost, 2 * costOf('claude-haiku-5-5', { input: 100, output: 20, cacheRead: 4000, cacheWrite: 0 }));
  });

  it('scores a posting with the profile and the CV read from the cache, the posting after it', async () => {
    const { seen } = fakeClaude(() => ({
      content: [{ type: 'text', text: JSON.stringify({ roles: ['Segretario/a'], reasons: ['Ha già fatto accoglienza'], redFlags: [], score: 81, track: 'other', trustNotes: [], trust: 70 }) }],
    } as Partial<Reply>));
    const { row } = db.upsertJob({
      source: 'freehire', sourceId: 'cloud-1', title: 'Segretario/a', company: 'Studio Prova', location: 'Borgo di Prova',
      description: 'Accoglienza e agenda in uno studio. '.repeat(10), url: 'https://example.com/cloud-1',
    });
    const score = await withProfileLlm(id, { priority: 'scoring' }, () => scoreJob(row, getProfile(id)!, 'Nessuna informazione', 'Distanza sconosciuta', 'CV di prova'));
    assert.equal(score.score, 81);
    const content = seen.requests[0]!.messages[0]!.content as { text: string; cache_control?: unknown }[];
    assert.equal(content.length, 2);
    assert.match(content[0]!.text, /^CANDIDATE: Alex Prova[\s\S]*CV di prova\n\n$/);
    assert.ok(content[0]!.cache_control);
    assert.match(content[1]!.text, /^COMPANY CHECK/);
    assert.equal(content[1]!.cache_control, undefined);
  });

  it('pauses the profile\'s work when the key stops working, says why, and tries again later', async () => {
    fakeClaude(() => authError());
    await assert.rejects(withProfileLlm(id, { priority: 'user' }, () => askJson('s', 'u', 'x', { type: 'object' })), CloudKeyError);
    assert.match((await ai('GET')).json<ProfileAi>().cloud?.problem ?? '', /non accetta la chiave/);
    assert.equal(cloudReady(id), false);
    await assert.rejects(withProfileLlm(id, { priority: 'user' }, () => askJson('s', 'u', 'x', { type: 'object' })), LlmTransientError);
    assert.equal(cloudReady(id, Date.now() + KEY_PAUSE_MS), true);
    // Stato says it too
    const status = (await local({ method: 'GET', url: '/api/status' })).json<{ problems: { text: string }[]; cloudAi: { name: string }[] }>();
    assert.equal(status.problems.filter((p) => p.text.startsWith('AI su internet di Alex Prova')).length, 1);
    assert.ok(status.cloudAi.some((c) => c.name === 'Alex Prova'));
    // A new key forgets the problem
    fakeClaude();
    await ai('PUT', { provider: 'anthropic', model: 'claude-haiku-5-5', key: KEY });
    assert.equal(cloudReady(id), true);
  });

  it('goes back to the AI on this computer, deleting the key', async () => {
    const r = await ai('DELETE');
    assert.equal(r.json<ProfileAi>().cloud, null);
    assert.equal(db.profileAiRow(id), undefined);
    assert.equal(r.json<ProfileAi>().usage.total.calls, 3, 'the answers received stay counted (a call refused for the key costs nothing)');
  });

  it('skips the postings of a profile whose AI cannot answer', () => {
    const { row } = db.upsertJob({
      source: 'freehire', sourceId: 'cloud-2', title: 'Impiegato/a', company: 'Studio Due', location: 'Borgo di Prova',
      description: 'Fatture e archivio. '.repeat(20), url: 'https://example.com/cloud-2',
    });
    db.createMatch(row.id, id, 'impiegato', null);
    assert.equal(db.nextPendingMatch()?.profileId, id);
    assert.equal(db.nextPendingMatch([id]), undefined);
  });
});

describe('when the AI on the internet fails, or a fallback model answers', async () => {
  const created = await local({ method: 'POST', url: '/api/profiles', payload: { name: 'Sam Prova', town: 'Borgo di Prova', queries: ['impiegato'] } });
  const id = created.json<Profile>().id;
  const ai = (method: 'GET' | 'PUT', payload?: object) => local({ method, url: `/api/profiles/${id}/ai`, ...(payload && { payload }) });
  const ask = () => withProfileLlm(id, { priority: 'user' }, () => askJson('s', 'u', 'x', { type: 'object' }));
  const problem = async () => (await ai('GET')).json<ProfileAi>().cloud?.problem ?? null;
  fakeClaude();
  await ai('PUT', { provider: 'anthropic', model: 'claude-haiku-5-5', key: KEY });

  it('Anthropic busy: the profile waits a few minutes, with nothing to fix in Profilo', async () => {
    fakeClaude(() => apiError(Anthropic.InternalServerError, 529, 'overloaded_error'));
    await assert.rejects(ask(), CloudBusyError);
    assert.equal(cloudReady(id), false);
    assert.equal(await problem(), null);
    // Its work waits without asking again, and says why
    await assert.rejects(ask(), CloudBusyError);
    assert.match(aiNotReady(id), /Anthropic non risponde/);
    db.setProfileAiProblem(id, 'Il credito Anthropic è finito');
    assert.match(aiNotReady(id), /non funziona ora: vedi «Quale AI usa»/, 'with a problem known, trying again would not help');
    db.setProfileAiProblem(id, null);
    assert.equal(cloudReady(id, Date.now() + BUSY_PAUSE_MS), true);
    // An answer ends the wait
    fakeClaude();
    await withLlm({ priority: 'user', cloud: cloudRoute(id)! }, () => askJson('s', 'u', 'x', { type: 'object' }));
    assert.equal(cloudReady(id), true);
  });

  it('a request Anthropic refused pauses the profile and says why', async () => {
    fakeClaude(() => apiError(Anthropic.BadRequestError, 400, 'invalid_request_error'));
    await assert.rejects(ask(), CloudRequestError);
    assert.match(await problem() ?? '', /^Anthropic ha rifiutato la richiesta/);
    assert.equal(cloudReady(id), false);
    fakeClaude();
    await ai('PUT', { provider: 'anthropic', model: 'claude-haiku-5-5', key: KEY });
    assert.equal(await problem(), null);
  });

  it('what a request with the old key met says nothing about the key saved meanwhile', async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    fakeClaude(async () => {
      await gate;
      return authError();
    });
    const pending = ask();
    assert.equal((await ai('PUT', { provider: 'anthropic', model: 'claude-haiku-5-5', key: OTHER_KEY })).statusCode, 200);
    release();
    await assert.rejects(pending, CloudKeyError);
    assert.equal(await problem(), null);
    assert.equal(cloudReady(id), true);
  });

  it('counts an answer from a fallback at the price of each model that ran', async () => {
    const t = { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    const tokens = { input: 1000, output: 100, cacheRead: 0, cacheWrite: 0 };
    fakeClaude(() => ({
      usage: { ...t, iterations: [{ type: 'message', model: 'claude-sonnet-5-5', ...t }, { type: 'fallback_message', model: 'claude-opus-4-8', ...t }] },
    } as unknown as Partial<Reply>));
    const before = (await ai('GET')).json<ProfileAi>().usage.total;
    await ask();
    const total = (await ai('GET')).json<ProfileAi>().usage.total;
    assert.equal(total.calls, before.calls + 1);
    // Sonnet at its price; a model not in the list at the chosen one's (Haiku)
    const expected = costOf('claude-sonnet-5-5', tokens) + costOf('claude-haiku-5-5', tokens);
    assert.ok(Math.abs(total.cost - before.cost - expected) < 1e-9, `${total.cost - before.cost} vs ${expected}`);
  });
});

describe('the household\'s key (#133): set by an admin, for the profiles the admin lets use it', async () => {
  const make = async (name: string) =>
    (await local({ method: 'POST', url: '/api/profiles', payload: { name, town: 'Borgo di Prova', queries: ['segretario'] } })).json<Profile>().id;
  const bea = await make('Bea Prova');
  const cris = await make('Cris Prova');
  const HOUSE_KEY = `sk-ant-api03-${'h'.repeat(40)}Casa`;
  const NEW_HOUSE_KEY = `sk-ant-api03-${'n'.repeat(40)}Nuov`;
  const household = (method: 'GET' | 'PUT' | 'DELETE', payload?: object) =>
    local({ method, url: method === 'DELETE' ? '/api/household-ai/anthropic' : '/api/household-ai', ...(payload && { payload }) });
  const grant = async (id: string, granted: boolean) =>
    (await local({ method: 'PUT', url: `/api/household-ai/profiles/${id}`, payload: { granted } })).json<HouseholdAi>();
  const ai = (id: string, method: 'GET' | 'PUT' | 'DELETE', payload?: object) =>
    local({ method, url: `/api/profiles/${id}/ai`, ...(payload && { payload }) });
  const useHousehold = (id: string) => ai(id, 'PUT', { provider: 'anthropic', model: 'claude-haiku-5-5', household: true });
  const ask = (id: string) => withProfileLlm(id, { priority: 'user' }, () => askJson('s', 'u', 'x', { type: 'object' }));

  it('starts with none, and lists every profile by name, none allowed', async () => {
    const v = (await household('GET')).json<HouseholdAi>();
    assert.deepEqual(v.keys, []);
    assert.deepEqual(v.profiles.find((p) => p.id === bea), { id: bea, name: 'Bea Prova', granted: false, using: null, monthlyLimit: null, spent: 0 });
  });

  it('is checked with Anthropic, kept sealed, and shown only by its last characters', async () => {
    const { seen, failCheck } = fakeClaude();
    assert.equal((await household('PUT', { provider: 'anthropic', key: 'abc123' })).statusCode, 400);
    failCheck(authError());
    assert.match((await household('PUT', { provider: 'anthropic', key: HOUSE_KEY })).json<{ error: string }>().error, /non accetta la chiave/);
    assert.equal(db.householdAiRow('anthropic'), undefined);
    failCheck(undefined);
    const r = await household('PUT', { provider: 'anthropic', key: ` ${HOUSE_KEY} ` });
    assert.equal(r.statusCode, 200);
    assert.ok(!r.body.includes(HOUSE_KEY));
    assert.deepEqual(r.json<HouseholdAi>().keys, [{ provider: 'anthropic', keyHint: '…Casa', problem: null, balance: null }]);
    assert.ok(!db.householdAiRow('anthropic')!.key_sealed.includes(HOUSE_KEY));
    assert.equal(open(db.householdAiRow('anthropic')!.key_sealed), HOUSE_KEY);
    assert.deepEqual(seen.checked, ['Casa:claude-haiku-5-5', 'Casa:claude-haiku-5-5']);
  });

  it('is offered in Profilo only to the profiles the admin lets use it', async () => {
    fakeClaude();
    assert.deepEqual((await ai(bea, 'GET')).json<ProfileAi>().household, []);
    const refused = await useHousehold(bea);
    assert.equal(refused.statusCode, 400);
    assert.match(refused.json<{ error: string }>().error, /chiave di casa/);
    assert.equal(db.profileAiRow(bea), undefined);
    assert.equal((await grant(bea, true)).profiles.find((p) => p.id === bea)?.granted, true);
    assert.deepEqual((await ai(bea, 'GET')).json<ProfileAi>().household, ['anthropic']);
    assert.deepEqual((await ai(cris, 'GET')).json<ProfileAi>().household, []);
    // Allowed is not chosen: the profile still uses the AI on this computer
    assert.equal((await ai(bea, 'GET')).json<ProfileAi>().cloud, null);
  });

  it('chosen by a profile, carries its work and is counted for it; changing the model keeps it', async () => {
    const { seen } = fakeClaude();
    const r = await useHousehold(bea);
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.json<ProfileAi>().cloud, { provider: 'anthropic', model: 'claude-haiku-5-5', keyFrom: 'household', keyHint: '…Casa', problem: null, limit: { monthly: null, from: 'household', reached: false }, balance: null });
    assert.equal(db.profileAiRow(bea)!.key_sealed, '', 'the profile keeps no copy of the household\'s key');
    await ask(bea);
    assert.deepEqual(seen.keys, [HOUSE_KEY]);
    assert.equal((await ai(bea, 'GET')).json<ProfileAi>().usage.total.calls, 1);
    const sonnet = await ai(bea, 'PUT', { provider: 'anthropic', model: 'claude-sonnet-5-5' });
    assert.equal(sonnet.json<ProfileAi>().cloud?.keyFrom, 'household');
    assert.equal(sonnet.json<ProfileAi>().cloud?.model, 'claude-sonnet-5-5');
    // Stato and Impostazioni say whose key
    const status = (await local({ method: 'GET', url: '/api/status' })).json<Status>();
    assert.equal(status.cloudAi.find((c) => c.profileId === bea)?.household, true);
    assert.equal((await household('GET')).json<HouseholdAi>().profiles.find((p) => p.id === bea)?.using, 'anthropic');
  });

  it('a new household key carries the work at once, and forgets what the old one met', async () => {
    fakeClaude(() => authError());
    await assert.rejects(ask(bea), CloudKeyError);
    assert.match((await ai(bea, 'GET')).json<ProfileAi>().cloud?.problem ?? '', /non accetta la chiave/);
    assert.equal(cloudReady(bea), false);
    const { seen } = fakeClaude();
    await household('PUT', { provider: 'anthropic', key: NEW_HOUSE_KEY });
    assert.equal(cloudReady(bea), true);
    assert.equal((await ai(bea, 'GET')).json<ProfileAi>().cloud?.problem, null);
    assert.equal((await ai(bea, 'GET')).json<ProfileAi>().cloud?.keyHint, '…Nuov');
    await ask(bea);
    assert.deepEqual(seen.keys, [NEW_HOUSE_KEY]);
  });

  it('a profile can go to a key of its own and back; leaving Claude keeps the household\'s key', async () => {
    fakeClaude();
    const own = await ai(bea, 'PUT', { provider: 'anthropic', model: 'claude-haiku-5-5', key: KEY });
    assert.equal(own.json<ProfileAi>().cloud?.keyFrom, 'own');
    assert.equal(open(db.profileAiRow(bea)!.key_sealed), KEY);
    const back = await useHousehold(bea);
    assert.equal(back.json<ProfileAi>().cloud?.keyFrom, 'household');
    assert.equal(db.profileAiRow(bea)!.key_sealed, '', 'its own key is gone');
    await ai(bea, 'DELETE');
    assert.equal(db.profileAiRow(bea), undefined);
    assert.ok(db.householdAiRow('anthropic'));
    assert.deepEqual((await ai(bea, 'GET')).json<ProfileAi>().household, ['anthropic']);
  });

  it('taking the leave away puts a profile that used it back on the AI on this computer; an own key stays', async () => {
    fakeClaude();
    await useHousehold(bea);
    await grant(cris, true);
    await ai(cris, 'PUT', { provider: 'anthropic', model: 'claude-haiku-5-5', key: OTHER_KEY });
    const v = await grant(bea, false);
    assert.deepEqual({ ...v.profiles.find((p) => p.id === bea), spent: 0 }, { id: bea, name: 'Bea Prova', granted: false, using: null, monthlyLimit: null, spent: 0 });
    assert.equal(db.profileAiRow(bea), undefined);
    assert.equal(cloudRoute(bea), undefined);
    await grant(cris, false);
    assert.equal(cloudRoute(cris)?.key, OTHER_KEY);
    assert.equal((await local({ method: 'PUT', url: '/api/household-ai/profiles/nessuno00001', payload: { granted: true } })).statusCode, 404);
    assert.equal((await local({ method: 'PUT', url: `/api/household-ai/profiles/${bea}`, payload: { granted: 'sì' } })).statusCode, 400);
  });

  it('removing it puts every profile that used it back on the AI on this computer', async () => {
    fakeClaude();
    await grant(bea, true);
    await useHousehold(bea);
    const r = (await household('DELETE')).json<HouseholdAi>();
    assert.deepEqual(r.keys, []);
    assert.equal(db.householdAiRow('anthropic'), undefined);
    assert.equal(db.profileAiRow(bea), undefined);
    assert.equal(db.profileAiRow(cris)?.key_from, 'own');
    assert.deepEqual((await ai(bea, 'GET')).json<ProfileAi>().household, [], 'the leave stays, but there is no key');
  });

  it('says when it can\'t be read on this computer, and is then not used', async () => {
    db.saveHouseholdAi('anthropic', 'v1.AAAA.BBBB.CCCC', '…Rott');
    db.saveProfileAi(bea, 'anthropic', 'claude-haiku-5-5', 'household');
    assert.match((await household('GET')).json<HouseholdAi>().keys[0]?.problem ?? '', /non si può leggere/);
    assert.match((await ai(bea, 'GET')).json<ProfileAi>().cloud?.problem ?? '', /chiave di casa non si può leggere/);
    assert.equal(cloudRoute(bea), undefined);
    assert.equal(cloudReady(bea), false);
    assert.equal((await ai(bea, 'PUT', { provider: 'anthropic', model: 'claude-opus-5-5' })).statusCode, 400);
    await household('DELETE');
  });

  it('is not saved when the leave goes while Anthropic checks it, and work under way then sends nothing more', async () => {
    fakeClaude();
    await household('PUT', { provider: 'anthropic', key: HOUSE_KEY });
    await grant(bea, true);
    // The check takes a moment: the admin takes the leave away meanwhile
    let reached!: () => void;
    let release!: () => void;
    const atCheck = new Promise<void>((r) => {
      reached = r;
    });
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const base = claude.client;
    claude.client = (key) => {
      const c = base(key);
      return {
        ...c,
        models: {
          retrieve: async (model) => {
            reached();
            await gate;
            return c.models.retrieve(model);
          },
        },
      };
    };
    const pending = useHousehold(bea);
    await atCheck;
    await grant(bea, false);
    release();
    const r = await pending;
    assert.equal(r.statusCode, 409);
    assert.equal(db.profileAiRow(bea), undefined, 'the leave taken away stays taken away');
    // A posting being judged when the leave goes: its next request doesn't leave
    fakeClaude();
    await grant(bea, true);
    await useHousehold(bea);
    const { seen } = fakeClaude();
    await assert.rejects(withProfileLlm(bea, { priority: 'user' }, async () => {
      await grant(bea, false);
      return askJson('s', 'u', 'x', { type: 'object' });
    }), CloudChangedError);
    assert.equal(seen.requests.length, 0);
  });

  it('a deleted profile takes its leave with it', async () => {
    await grant(cris, true);
    assert.equal((await local({ method: 'DELETE', url: `/api/profiles/${cris}` })).statusCode, 200);
    assert.equal(db.householdGranted(cris), false);
  });
});

describe('the estimate shown before choosing', () => {
  it('follows the issue\'s numbers: about 20 $ a month on Opus, 10 on Sonnet, half a dollar on Haiku', () => {
    assert.equal(Math.round(monthlyEstimate('claude-opus-5-5')), 20);
    assert.equal(Math.round(monthlyEstimate('claude-sonnet-5-5')), 10);
    assert.equal(Math.round(monthlyEstimate('claude-haiku-5-5') * 10) / 10, 0.5);
  });
});

describe('the monthly spending limit: Job Radar\'s own count, from the tokens each answer reports', async () => {
  const make = async (name: string) =>
    (await local({ method: 'POST', url: '/api/profiles', payload: { name, town: 'Borgo di Prova', queries: ['segretario'] } })).json<Profile>().id;
  const eli = await make('Eli Prova');
  const fra = await make('Fra Prova');
  const limit = (id: string, monthly: unknown) => local({ method: 'PUT', url: `/api/profiles/${id}/ai/limit`, payload: { monthly } });
  const view = async (id: string) => (await local({ method: 'GET', url: `/api/profiles/${id}/ai` })).json<ProfileAi>();
  const spend = (id: string, cost: number, at = new Date()) =>
    db.addAiUsage(id, 'claude-haiku-5-5', { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, cost, at);
  const ask = (id: string) => withProfileLlm(id, { priority: 'user' }, () => askJson('s', 'u', 'x', { type: 'object' }));

  it('takes dollars, more than nothing and up to 1000, rounded to the cent; or none', async () => {
    fakeClaude();
    await local({ method: 'PUT', url: `/api/profiles/${eli}/ai`, payload: { provider: 'anthropic', model: 'claude-haiku-5-5', key: KEY } });
    for (const bad of [0, -1, 1001, 'cinque', '5', undefined]) assert.equal((await limit(eli, bad)).statusCode, 400, String(bad));
    const r = await limit(eli, 2.499);
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.json<ProfileAi>().cloud?.limit, { monthly: 2.5, from: 'own', reached: false });
    assert.equal((await limit(eli, null)).json<ProfileAi>().cloud?.limit.monthly, null);
  });

  it('at the limit the profile\'s work waits, sending nothing, until the limit is raised', async () => {
    const { seen } = fakeClaude();
    await limit(eli, 1);
    spend(eli, 1.2);
    assert.equal(cloudReady(eli), false);
    await assert.rejects(ask(eli), (err) => err instanceof CloudKeyError && /limite di spesa del mese/.test(err.message));
    assert.equal(seen.requests.length, 0);
    assert.match(aiNotReady(eli), /limite di spesa del mese: riparte il 1° /);
    assert.equal((await view(eli)).cloud?.limit.reached, true);
    const problem = aiSpendProblems([{ id: eli, name: 'Eli Prova' }]).find((p) => p.key === `ai-limit:${eli}`);
    assert.match(problem?.text ?? '', /Eli Prova ha raggiunto il limite.*1,00 \$.*nel Profilo di Eli Prova/s);
    await limit(eli, 5);
    assert.equal(cloudReady(eli), true);
    await ask(eli);
    assert.equal(seen.requests.length, 1);
  });

  it('asks nothing on a full disk, where what it costs could not be counted', async () => {
    const { seen } = fakeClaude();
    db.db.exec('PRAGMA query_only = ON'); // it reads, it can't write
    try {
      await assert.rejects(ask(eli), /readonly/);
    } finally {
      db.db.exec('PRAGMA query_only = OFF');
    }
    assert.equal(seen.requests.length, 0);
  });

  it('counts only this month: what was spent before doesn\'t', async () => {
    const before = new Date();
    before.setMonth(before.getMonth() - 2);
    spend(eli, 50, before);
    assert.equal(cloudReady(eli), true);
    assert.ok((await view(eli)).usage.total.cost > 50);
  });

  it('the limit stays when the profile goes back to the AI on this computer', async () => {
    await local({ method: 'DELETE', url: `/api/profiles/${eli}/ai` });
    assert.equal(db.ownLimit(eli), 5);
  });

  it('with the household\'s key the admin\'s limit applies, set in Impostazioni, not the person\'s', async () => {
    fakeClaude();
    await local({ method: 'PUT', url: '/api/household-ai', payload: { provider: 'anthropic', key: `sk-ant-api03-${'h'.repeat(40)}Casa` } });
    const set = (body: object) => local({ method: 'PUT', url: `/api/household-ai/profiles/${fra}`, payload: body });
    const refused = await set({ monthlyLimit: 3 });
    assert.equal(refused.statusCode, 400);
    assert.match(refused.json<{ error: string }>().error, /Prima concedi/);
    assert.equal((await set({ granted: true, monthlyLimit: 0 })).statusCode, 400);
    assert.equal((await set({})).statusCode, 400);
    const r = (await set({ granted: true, monthlyLimit: 0.5 })).json<HouseholdAi>();
    assert.deepEqual(r.profiles.find((p) => p.id === fra), { id: fra, name: 'Fra Prova', granted: true, using: null, monthlyLimit: 0.5, spent: 0 });
    await local({ method: 'PUT', url: `/api/profiles/${fra}/ai`, payload: { provider: 'anthropic', model: 'claude-haiku-5-5', household: true } });
    // The person's own limit is for their own key
    await limit(fra, 100);
    assert.deepEqual((await view(fra)).cloud?.limit, { monthly: 0.5, from: 'household', reached: false });
    spend(fra, 0.6);
    assert.equal(cloudReady(fra), false);
    assert.match(aiSpendProblems([{ id: fra, name: 'Fra Prova' }])[0]?.text ?? '', /in Impostazioni → «AI su internet»/);
    // Raised by the admin, alone in the body
    assert.equal((await set({ monthlyLimit: null })).json<HouseholdAi>().profiles.find((p) => p.id === fra)?.monthlyLimit, null);
    assert.equal(cloudReady(fra), true);
  });

  it('warns at 80% and at the limit, saying where it is raised and when the AI starts again', () => {
    assert.equal(spendLevel(0.79, 1), 0);
    assert.equal(spendLevel(0.8, 1), 80);
    assert.equal(spendLevel(1, 1), 100);
    assert.equal(spendLevel(500, null), 0);
    const c = {
      profileId: eli, name: 'Eli <Prova>', model: 'claude-haiku-5-5', household: false, month: { calls: 9, cost: 4.1 }, total: { calls: 9, cost: 4.1 },
      limit: { monthly: 5, from: 'own' as const, reached: false }, balance: null, problem: null,
    };
    assert.match(spendMessage(c, 80, '2026-12-07'), /Eli &lt;Prova&gt; ha speso l'80%.*4,10 \$ su 5,00 \$.*riparte il 1° gennaio/s);
    assert.match(spendMessage({ ...c, limit: { ...c.limit, from: 'household' } }, 100, '2026-03-31'), /raggiunto.*il 1° aprile.*Impostazioni/s);
  });
});
