import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import Anthropic from '@anthropic-ai/sdk';
import type { ProfileAi } from '../../../shared/cloudAi.ts';
import { costOf, monthlyEstimate } from '../../../shared/cloudAi.ts';
import type { Profile } from '../../../shared/types.ts';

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
const { CloudKeyError, LlmTransientError } = await import('../src/aiErrors.ts');
const { cloudReady, KEY_PAUSE_MS } = await import('../src/cloudAi.ts');
const { askJson, scoreJob, withLlm, withProfileLlm } = await import('../src/scorer.ts');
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

type Params = Parameters<ClaudeClient['beta']['messages']['create']>[0];
type Reply = Awaited<ReturnType<ClaudeClient['beta']['messages']['create']>>;

/** A fake Claude: records the requests and the keys, answers with `answer` (or throws it) */
function fakeClaude(answer: (p: Params) => Partial<Reply> | Error = () => ({})) {
  const seen = { requests: [] as Params[], keys: [] as string[], checked: [] as string[] };
  let checkWith: Error | undefined;
  const client = (key: string): ClaudeClient => ({
    beta: {
      messages: {
        create: async (p) => {
          seen.keys.push(key);
          seen.requests.push(p);
          const a = answer(p);
          if (a instanceof Error) throw a;
          return {
            content: [{ type: 'text', text: '{"ok":true}' }], stop_reason: 'end_turn',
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
    assert.deepEqual(await askClaude(client, q), {
      text: '{"ok":true}', truncated: false, refused: false, tokens: { input: 100, output: 20, cacheRead: 4000, cacheWrite: 0 },
    });
    assert.equal(seen.requests.length, 1);
    fakeClaude(() => ({ stop_reason: 'max_tokens' }));
    assert.equal((await askClaude(claude.client(KEY), q)).truncated, true);
    fakeClaude(() => ({ stop_reason: 'refusal', content: [] }));
    assert.equal((await askClaude(claude.client(KEY), q)).refused, true);
  });

  it('errors: the key\'s and the credit\'s pause the profile, busy and offline come back later, others are final', () => {
    assert.ok(claudeError(authError()) instanceof CloudKeyError);
    assert.ok(claudeError(new Anthropic.PaymentRequiredError(402, {}, 'billing', headers)) instanceof CloudKeyError);
    assert.ok(claudeError(new Anthropic.NotFoundError(404, {}, 'model', headers)) instanceof CloudKeyError);
    for (const passing of [new Anthropic.RateLimitError(429, {}, 'slow down', headers), new Anthropic.InternalServerError(529, {}, 'overloaded', headers),
      new Anthropic.APIConnectionError({ message: 'offline' })]) {
      const e = claudeError(passing);
      assert.ok(e instanceof LlmTransientError && !(e instanceof CloudKeyError), passing.message);
    }
    const final = claudeError(new Anthropic.BadRequestError(400, {}, 'bad schema', headers));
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
    assert.deepEqual(r.json<ProfileAi>(), { cloud: null, usage: { month: { calls: 0, cost: 0 }, total: { calls: 0, cost: 0 } } });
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
    assert.deepEqual(r.json<ProfileAi>().cloud, { provider: 'anthropic', model: 'claude-haiku-5-5', keyHint: '…Wxyz', problem: null });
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
    const status = (await local({ method: 'GET', url: '/api/status' })).json<{ problems: string[]; cloudAi: { name: string }[] }>();
    assert.ok(status.problems.some((p) => p.startsWith('AI su internet di Alex Prova')));
    assert.deepEqual(status.cloudAi.map((c) => c.name), ['Alex Prova']);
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

describe('the estimate shown before choosing', () => {
  it('follows the issue\'s numbers: about 20 $ a month on Opus, 10 on Sonnet, half a dollar on Haiku', () => {
    assert.equal(Math.round(monthlyEstimate('claude-opus-5-5')), 20);
    assert.equal(Math.round(monthlyEstimate('claude-sonnet-5-5')), 10);
    assert.equal(Math.round(monthlyEstimate('claude-haiku-5-5') * 10) / 10, 0.5);
  });
});
