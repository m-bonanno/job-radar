import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import type { HouseholdAi, ProfileAi } from '../../../shared/cloudAi.ts';
import { costOf, monthlyEstimate, peakHour } from '../../../shared/cloudAi.ts';
import type { Profile } from '../../../shared/types.ts';

// DeepSeek as the AI on the internet of a profile that chose it (#187): what it is asked, what comes back, its
// errors, the key checked before it is saved, the profile's work going to it, and its price by the hour. DeepSeek
// is always a fake: no request leaves the test, and nothing here spends money. Invented names and keys only.
process.env.PORT = '4317';
process.env.AUTH_MODE = 'none';
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown) => {
  throw new Error(`no network in tests: ${String(url)}`);
}) as typeof fetch;

const { askDeepSeek, checkDeepSeekKey, deepseek, deepSeekBalance, deepSeekRequest, fitsSchema, RETRY_WAITS_MS } = await import('../src/deepseek.ts');
const { balanceOf, readBalance } = await import('../src/cloudAi.ts');
const { aiSpendProblems, balanceMessage } = await import('../src/aiSpend.ts');
const { CLOUD_REFUSED, CloudBusyError, CloudKeyError, CloudRequestError, LlmTransientError } = await import('../src/aiErrors.ts');
const { aiNotReady, askJson, withProfileLlm } = await import('../src/scorer.ts');
const db = await import('../src/db.ts');
const { open } = await import('../src/secretBox.ts');
const { buildApp } = await import('../src/app.ts');
const app = await buildApp();
await app.ready();
const local = (opts: { method: 'GET' | 'PUT' | 'POST' | 'DELETE'; url: string; payload?: object }) =>
  app.inject({ ...opts, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' } });
after(async () => {
  await app.close();
  globalThis.fetch = realFetch;
});

const KEY = `sk-${'d'.repeat(28)}Wxyz`;
const ANTHROPIC_KEY = `sk-ant-api03-${'k'.repeat(40)}Abcd`;
const SCHEMA = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] };
const question = { model: 'deepseek-flash', system: 'Istruzioni', user: 'Domanda', schema: SCHEMA, maxTokens: 300, temperature: 0 };
const USAGE = { prompt_tokens: 5000, completion_tokens: 300, prompt_cache_hit_tokens: 4200, prompt_cache_miss_tokens: 800 };

type Reply = { status: number; body: unknown } | Error;
const completion = (content: string | null, finish = 'stop'): Reply =>
  ({ status: 200, body: { choices: [{ finish_reason: finish, message: { content } }], usage: USAGE } });
const failure = (status: number, message = 'error'): Reply => ({ status, body: { error: { message, type: 'invalid_request_error' } } });
const MODELS: Reply = { status: 200, body: { object: 'list', data: [{ id: 'deepseek-flash' }, { id: 'deepseek-v4-pro' }] } };

/** The credit as GET /user/balance gives it: amounts as strings */
const BALANCE: Reply = { status: 200, body: { is_available: true, balance_infos: [{ currency: 'USD', total_balance: '4.20', granted_balance: '0.00', topped_up_balance: '4.20' }] } };

/** A fake DeepSeek: `chat` answers each chat completion (the nth call), `models` the model list, `balance` the credit; calls and pauses recorded */
function fakeDeepSeek(chat: (n: number) => Reply = () => completion('{"ok":true}'), models: () => Reply = () => MODELS, balance: () => Reply = () => BALANCE) {
  const seen = { calls: [] as { path: string; key: string; body: Record<string, unknown> | undefined }[], waits: [] as number[] };
  let chats = 0;
  deepseek.fetch = async (url, init) => {
    const path = url.replace('https://api.deepseek.com', '');
    const key = (init.headers as Record<string, string>).Authorization!.replace(/^Bearer /, '');
    seen.calls.push({ path, key, body: typeof init.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : undefined });
    const reply = path === '/models' ? models() : path === '/user/balance' ? balance() : chat(++chats);
    if (reply instanceof Error) throw reply;
    return new Response(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body), { status: reply.status });
  };
  deepseek.wait = async (ms) => {
    seen.waits.push(ms);
  };
  return seen;
}

describe('what DeepSeek is asked', () => {
  it('JSON mode with the schema at the end of the instructions, no reasoning pass, the scorer\'s temperature', () => {
    const body = deepSeekRequest(question);
    assert.equal(body.model, 'deepseek-flash');
    assert.deepEqual(body.response_format, { type: 'json_object' });
    assert.deepEqual(body.thinking, { type: 'disabled' });
    assert.equal(body.stream, false);
    assert.equal(body.temperature, 0);
    assert.equal(body.max_tokens, 300);
    const [system, user] = body.messages as { role: string; content: string }[];
    // The instructions first, as they are, so DeepSeek's cache keeps them for every posting of a profile
    assert.ok(system!.content.startsWith('Istruzioni\n\n'));
    assert.match(system!.content, /one valid JSON object only/);
    assert.ok(system!.content.endsWith(JSON.stringify(SCHEMA)));
    assert.deepEqual(user, { role: 'user', content: 'Domanda' });
    assert.equal('temperature' in deepSeekRequest({ ...question, temperature: undefined }), false);
  });

  it('holds an answer to the schema: types, enums, required properties, items, anyOf; never limits', () => {
    const schema = {
      type: 'object',
      properties: {
        score: { type: 'integer', minimum: 0, maximum: 100 },
        track: { type: 'string', enum: ['main', 'other'] },
        reasons: { type: 'array', items: { type: 'string', maxLength: 5 }, maxItems: 1 },
        company: { anyOf: [{ type: 'string' }, { type: 'null' }] },
      },
      required: ['score', 'track'],
    };
    assert.equal(fitsSchema({ score: 70, track: 'main', reasons: ['una frase lunga', 'due'], company: null }, schema), true);
    assert.equal(fitsSchema({ score: 170, track: 'other', extra: true }, schema), true, 'the scorer clamps and cuts itself');
    assert.equal(fitsSchema({ track: 'main' }, schema), false);
    assert.equal(fitsSchema({ score: 70.5, track: 'main' }, schema), false);
    assert.equal(fitsSchema({ score: 70, track: 'altro' }, schema), false);
    assert.equal(fitsSchema({ score: 70, track: 'main', reasons: [3] }, schema), false);
    assert.equal(fitsSchema({ score: 70, track: 'main', company: 3 }, schema), false);
    assert.equal(fitsSchema([], schema), false);
  });
});

describe('what comes back from DeepSeek', () => {
  it('the text and the tokens, its cache read apart; nothing paid to write it', async () => {
    const seen = fakeDeepSeek();
    const answer = await askDeepSeek(KEY, question);
    assert.equal(answer.text, '{"ok":true}');
    assert.deepEqual(answer.tokens, { input: 800, output: 300, cacheRead: 4200, cacheWrite: 0 });
    assert.deepEqual(answer.attempts, [{ model: 'deepseek-flash', tokens: answer.tokens }]);
    assert.deepEqual(seen.calls.map((c) => [c.path, c.key]), [['/chat/completions', KEY]]);
  });

  it('reads past the empty lines a waiting request gets first', async () => {
    fakeDeepSeek(() => ({ status: 200, body: `\n\n\n${JSON.stringify((completion('{"ok":false}') as { body: unknown }).body)}` }));
    assert.equal((await askDeepSeek(KEY, question)).text, '{"ok":false}');
  });

  it('a cut-off answer, a refused one; spaces, prose or JSON off the schema come back empty, to be asked again', async () => {
    fakeDeepSeek(() => completion('{"ok":', 'length'));
    assert.equal((await askDeepSeek(KEY, question)).truncated, true);
    fakeDeepSeek(() => completion('', 'content_filter'));
    assert.equal((await askDeepSeek(KEY, question)).refused, true);
    // Stopped by its content review: about this text, so the profile isn't paused
    fakeDeepSeek(() => failure(400, 'Content Exists Risk'));
    await assert.rejects(askDeepSeek(KEY, question), (e) => e instanceof Error && !(e instanceof LlmTransientError) && e.message === CLOUD_REFUSED);
    for (const content of ['   ', null, 'Ecco la risposta: sì', '{"ok":"sì"}', '{"altro":true}']) {
      fakeDeepSeek(() => completion(content));
      const answer = await askDeepSeek(KEY, question);
      assert.equal(answer.text, '', String(content));
      assert.equal(answer.refused || answer.truncated, false);
    }
  });

  it('errors: the key and the credit pause the profile, a refused request too, each said in Italian', async () => {
    fakeDeepSeek(() => failure(401, 'Authentication Fails'));
    await assert.rejects(askDeepSeek(KEY, question), (e) => e instanceof CloudKeyError && /DeepSeek non accetta la chiave/.test(e.message));
    fakeDeepSeek(() => failure(402, 'Insufficient Balance'));
    await assert.rejects(askDeepSeek(KEY, question), (e) => e instanceof CloudKeyError && /Il credito DeepSeek è finito/.test(e.message));
    fakeDeepSeek(() => failure(400, 'Model Not Exist'));
    await assert.rejects(askDeepSeek(KEY, question), (e) => e instanceof CloudKeyError && /modello non è disponibile/.test(e.message));
    const seen = fakeDeepSeek(() => failure(422, 'max_tokens is too large'));
    await assert.rejects(askDeepSeek(KEY, question), (e) => e instanceof CloudRequestError && /rifiutato la richiesta: max_tokens/.test(e.message));
    assert.equal(seen.calls.length, 1, 'not tried again');
  });

  it('busy, overloaded or out of reach: tried twice more after a pause, then the profile waits a little', async () => {
    let seen = fakeDeepSeek(() => failure(429, 'Rate Limit Reached'));
    await assert.rejects(askDeepSeek(KEY, question), CloudBusyError);
    assert.equal(seen.calls.length, 3);
    assert.deepEqual(seen.waits, RETRY_WAITS_MS);
    seen = fakeDeepSeek((n) => (n === 1 ? failure(503, 'Server Overloaded') : completion('{"ok":true}')));
    assert.equal((await askDeepSeek(KEY, question)).text, '{"ok":true}');
    assert.equal(seen.calls.length, 2);
    seen = fakeDeepSeek(() => new TypeError('fetch failed'));
    await assert.rejects(askDeepSeek(KEY, question), (e) => e instanceof CloudBusyError && /fetch failed/.test(e.message));
    fakeDeepSeek(() => completion('', 'insufficient_system_resource'));
    await assert.rejects(askDeepSeek(KEY, question), CloudBusyError);
  });

  it('checks a key with the model list, which costs nothing', async () => {
    const seen = fakeDeepSeek();
    assert.equal(await checkDeepSeekKey(KEY, 'deepseek-v4-pro'), undefined);
    assert.deepEqual(seen.calls.map((c) => [c.path, c.key, c.body]), [['/models', KEY, undefined]]);
    fakeDeepSeek(undefined, () => ({ status: 200, body: { data: [{ id: 'deepseek-flash' }] } }));
    assert.match(await checkDeepSeekKey(KEY, 'deepseek-v4-pro') ?? '', /modello non è disponibile/);
    fakeDeepSeek(undefined, () => failure(401));
    assert.match(await checkDeepSeekKey(KEY, 'deepseek-flash') ?? '', /non accetta la chiave/);
    fakeDeepSeek(undefined, () => failure(503));
    assert.equal(await checkDeepSeekKey(KEY, 'deepseek-flash'), 'DeepSeek non risponde ora: riprova tra qualche minuto');
  });
});

describe('«Quale AI usa» in Profilo, with DeepSeek', async () => {
  const created = await local({ method: 'POST', url: '/api/profiles', payload: { name: 'Bea Prova', town: 'Borgo di Prova', queries: ['segretario'] } });
  const id = created.json<Profile>().id;
  const ai = (payload: object) => local({ method: 'PUT', url: `/api/profiles/${id}/ai`, payload });

  it('takes only a DeepSeek key for a DeepSeek model, checked with DeepSeek, kept sealed', async () => {
    const seen = fakeDeepSeek();
    const wrong = await ai({ provider: 'deepseek', model: 'deepseek-flash', key: ANTHROPIC_KEY });
    assert.equal(wrong.statusCode, 400);
    assert.match(wrong.json<{ error: string }>().error, /Non sembra una chiave DeepSeek: inizia con «sk-»/);
    assert.equal((await ai({ provider: 'anthropic', model: 'deepseek-flash', key: KEY })).statusCode, 400, 'the model and the company go together');
    assert.equal(seen.calls.length, 0);

    const r = await ai({ provider: 'deepseek', model: 'deepseek-flash', key: KEY });
    assert.equal(r.statusCode, 200, r.body);
    assert.deepEqual(r.json<ProfileAi>().cloud, { provider: 'deepseek', model: 'deepseek-flash', keyFrom: 'own', keyHint: '…Wxyz', problem: null, limit: { monthly: null, from: 'own', reached: false }, balance: null });
    assert.deepEqual(seen.calls.map((c) => [c.path, c.key]), [['/models', KEY]]);
    assert.ok(!r.body.includes(KEY));
    assert.equal(open(db.profileAiRow(id)!.key_sealed), KEY);
  });

  it('never sends the DeepSeek key to Anthropic: Claude needs a key of its own', async () => {
    const r = await ai({ provider: 'anthropic', model: 'claude-haiku-5-5' });
    assert.equal(r.statusCode, 400);
    assert.match(r.json<{ error: string }>().error, /Incolla la chiave della tua API Anthropic/);
    assert.equal(db.profileAiRow(id)?.provider, 'deepseek');
  });

  it('sends the profile\'s work to DeepSeek, and counts it at the price of the hour', async () => {
    const seen = fakeDeepSeek();
    const answer = await withProfileLlm(id, { priority: 'user' }, () => askJson<{ ok: boolean }>('Istruzioni', 'Domanda', 'prova', SCHEMA));
    assert.deepEqual(answer, { ok: true });
    assert.deepEqual(seen.calls.map((c) => [c.path, c.key, c.body?.model]), [['/chat/completions', KEY, 'deepseek-flash']]);
    const usage = (await local({ method: 'GET', url: `/api/profiles/${id}/ai` })).json<ProfileAi>().usage;
    assert.equal(usage.total.calls, 1);
    const full = costOf('deepseek-flash', { input: 800, output: 300, cacheRead: 4200, cacheWrite: 0 });
    assert.ok([full, full / 2].includes(usage.total.cost), String(usage.total.cost));
  });

  it('asks once more, a little differently, when the answer doesn\'t fit the schema', async () => {
    const seen = fakeDeepSeek((n) => completion(n === 1 ? '{"altro":1}' : '{"ok":true}'));
    assert.deepEqual(await withProfileLlm(id, { priority: 'user' }, () => askJson('Istruzioni', 'Domanda', 'prova', SCHEMA)), { ok: true });
    assert.equal(seen.calls.length, 2);
    assert.equal(seen.calls[0]!.body?.temperature, 0);
    assert.ok(Number(seen.calls[1]!.body?.temperature) >= 0.2);
  });

  it('DeepSeek busy: the profile waits a few minutes, and the page names DeepSeek', async () => {
    fakeDeepSeek(() => failure(503, 'Server Overloaded'));
    await assert.rejects(withProfileLlm(id, { priority: 'user' }, () => askJson('s', 'u', 'x', SCHEMA)), CloudBusyError);
    assert.equal(aiNotReady(id), 'DeepSeek non risponde ora: riprova tra qualche minuto');
    await assert.rejects(withProfileLlm(id, { priority: 'user' }, () => askJson('s', 'u', 'x', SCHEMA)), /DeepSeek non risponde ora/);
  });
});

describe('a household key for DeepSeek, next to Anthropic\'s (#187)', async () => {
  const created = await local({ method: 'POST', url: '/api/profiles', payload: { name: 'Cris Prova', town: 'Borgo di Prova', queries: ['segretario'] } });
  const id = created.json<Profile>().id;
  const HOUSE_KEY = `sk-${'h'.repeat(28)}Casa`;
  const household = (method: 'GET' | 'PUT' | 'DELETE', payload?: object, provider = 'deepseek') =>
    local({ method, url: method === 'DELETE' ? `/api/household-ai/${provider}` : '/api/household-ai', ...(payload && { payload }) });

  it('takes only a DeepSeek key, checked with DeepSeek, kept sealed and shown by its last characters', async () => {
    const seen = fakeDeepSeek();
    const wrong = await household('PUT', { provider: 'deepseek', key: ANTHROPIC_KEY });
    assert.equal(wrong.statusCode, 400);
    assert.match(wrong.json<{ error: string }>().error, /Non sembra una chiave DeepSeek/);
    assert.equal((await household('PUT', { provider: 'mistral', key: HOUSE_KEY })).statusCode, 400);
    assert.equal(seen.calls.length, 0);
    const r = await household('PUT', { provider: 'deepseek', key: HOUSE_KEY });
    assert.equal(r.statusCode, 200, r.body);
    assert.ok(!r.body.includes(HOUSE_KEY));
    assert.deepEqual(r.json<HouseholdAi>().keys, [{ provider: 'deepseek', keyHint: '…Casa', problem: null, balance: null }]);
    assert.deepEqual(seen.calls.map((c) => [c.path, c.key]), [['/models', HOUSE_KEY]]);
    assert.equal(open(db.householdAiRow('deepseek')!.key_sealed), HOUSE_KEY);
  });

  it('is offered with DeepSeek to the profiles allowed, and carries their work', async () => {
    assert.deepEqual((await local({ method: 'GET', url: `/api/profiles/${id}/ai` })).json<ProfileAi>().household, []);
    await local({ method: 'PUT', url: `/api/household-ai/profiles/${id}`, payload: { granted: true } });
    assert.deepEqual((await local({ method: 'GET', url: `/api/profiles/${id}/ai` })).json<ProfileAi>().household, ['deepseek']);
    // There is no household key for Claude: choosing it with the household's is refused
    const claude = await local({ method: 'PUT', url: `/api/profiles/${id}/ai`, payload: { provider: 'anthropic', model: 'claude-haiku-5-5', household: true } });
    assert.equal(claude.statusCode, 400);
    const seen = fakeDeepSeek();
    const r = await local({ method: 'PUT', url: `/api/profiles/${id}/ai`, payload: { provider: 'deepseek', model: 'deepseek-flash', household: true } });
    assert.equal(r.statusCode, 200, r.body);
    assert.deepEqual(r.json<ProfileAi>().cloud, { provider: 'deepseek', model: 'deepseek-flash', keyFrom: 'household', keyHint: '…Casa', problem: null, limit: { monthly: null, from: 'household', reached: false }, balance: null });
    assert.equal((await household('GET')).json<HouseholdAi>().profiles.find((p) => p.id === id)?.using, 'deepseek');
    await withProfileLlm(id, { priority: 'user' }, () => askJson('Istruzioni', 'Domanda', 'prova', SCHEMA));
    assert.deepEqual(seen.calls.filter((c) => c.path === '/chat/completions').map((c) => c.key), [HOUSE_KEY]);
  });

  it('removed, puts the profiles that used it back on the AI on this computer; an unknown company is not found', async () => {
    assert.equal((await household('DELETE', undefined, 'mistral')).statusCode, 404);
    // Removing Anthropic's, which isn't there, leaves DeepSeek's alone
    assert.equal((await household('DELETE', undefined, 'anthropic')).json<HouseholdAi>().keys.length, 1);
    const r = (await household('DELETE')).json<HouseholdAi>();
    assert.deepEqual(r.keys, []);
    assert.equal(db.householdAiRow('deepseek'), undefined);
    assert.equal(db.profileAiRow(id), undefined);
  });
});

describe('DeepSeek\'s price by the hour', () => {
  it('is full from 01:00 to 04:00 and from 06:00 to 10:00 UTC on weekdays, half the rest of the week', () => {
    assert.equal(peakHour(new Date('2026-12-07T07:30:00Z')), true, 'Monday morning');
    assert.equal(peakHour(new Date('2026-12-08T01:00:00Z')), true);
    assert.equal(peakHour(new Date('2026-12-08T04:00:00Z')), false);
    assert.equal(peakHour(new Date('2026-12-08T10:00:00Z')), false);
    assert.equal(peakHour(new Date('2026-12-05T07:30:00Z')), false, 'Saturday');
    const tokens = { input: 1000, output: 1000, cacheRead: 1000, cacheWrite: 0 };
    const full = costOf('deepseek-flash', tokens);
    assert.equal(costOf('deepseek-flash', tokens, new Date('2026-12-07T07:30:00Z')), full);
    assert.equal(costOf('deepseek-flash', tokens, new Date('2026-12-05T07:30:00Z')), full / 2);
    assert.equal(costOf('claude-haiku-5-5', tokens, new Date('2026-12-05T07:30:00Z')), costOf('claude-haiku-5-5', tokens), 'Claude costs the same at any hour');
  });

  it('gives the estimate shown before choosing with the postings spread over the week', () => {
    // 1,29 $ a month at the full price, 0,78 $ spread over the week's hours
    assert.equal(Math.round(monthlyEstimate('deepseek-flash') * 100), 78);
    assert.equal(Math.round(monthlyEstimate('deepseek-v4-pro') * 100), 307);
  });
});

describe('DeepSeek\'s credit, from its own API', () => {
  const LOW: Reply = { status: 200, body: { is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '3.50' }] } };
  const EMPTY: Reply = { status: 200, body: { is_available: false, balance_infos: [{ currency: 'USD', total_balance: '0.00' }] } };

  it('reads whether the key still answers and the amount in each currency, with the same key', async () => {
    const seen = fakeDeepSeek();
    assert.deepEqual(await deepSeekBalance(KEY), { available: true, amounts: [{ currency: 'USD', total: 4.2 }] });
    assert.deepEqual(seen.calls.map((c) => [c.path, c.key]), [['/user/balance', KEY]]);
    fakeDeepSeek(undefined, undefined, () => failure(401, 'Authentication Fails'));
    await assert.rejects(deepSeekBalance(KEY), CloudKeyError);
    fakeDeepSeek(undefined, undefined, () => ({ status: 200, body: { balance: 4 } }));
    await assert.rejects(deepSeekBalance(KEY), /illeggibile/);
  });

  it('is read at most once in the time given, and a failure keeps the one before', async () => {
    const other = `sk-${'e'.repeat(28)}Efgh`;
    let seen = fakeDeepSeek(undefined, undefined, () => LOW);
    const at = Date.now();
    await readBalance(other, 60_000, at);
    assert.deepEqual(balanceOf(other), { ...balanceOf(other)!, available: true, amounts: [{ currency: 'CNY', total: 3.5 }], low: true });
    await readBalance(other, 60_000, at + 30_000);
    assert.equal(seen.calls.length, 1, 'still fresh');
    seen = fakeDeepSeek(undefined, undefined, () => failure(500, 'down'));
    await readBalance(other, 60_000, Date.now() + 120_000);
    assert.equal(balanceOf(other)?.amounts[0]?.total, 3.5);
    fakeDeepSeek(undefined, undefined, () => EMPTY);
    await readBalance(other, 0);
    assert.equal(balanceOf(other)?.low, true);
    assert.equal(balanceOf(other)?.available, false);
    assert.match(balanceMessage('di casa', '…Efgh', balanceOf(other)!), /Credito DeepSeek finito.*chiave di casa \(…Efgh\).*0,00 \$/s);
  });

  it('shows in Profilo for a profile that uses DeepSeek, and in Stato\'s problems when low', async () => {
    const created = await local({ method: 'POST', url: '/api/profiles', payload: { name: 'Dani Prova', town: 'Borgo di Prova', queries: ['segretario'] } });
    const id = created.json<Profile>().id;
    const key = `sk-${'f'.repeat(28)}Ijkl`;
    fakeDeepSeek();
    assert.equal((await local({ method: 'PUT', url: `/api/profiles/${id}/ai`, payload: { provider: 'deepseek', model: 'deepseek-flash', key } })).statusCode, 200);
    const view = (await local({ method: 'GET', url: `/api/profiles/${id}/ai` })).json<ProfileAi>();
    assert.deepEqual(view.cloud?.balance && { ...view.cloud.balance, checkedAt: '' },
      { available: true, amounts: [{ currency: 'USD', total: 4.2 }], low: false, checkedAt: '' });
    const name = new Map([[id, 'Dani Prova']]);
    assert.deepEqual(aiSpendProblems([{ id, name: 'Dani Prova' }]).filter((p) => p.key.startsWith('ai-balance')), []);
    fakeDeepSeek(undefined, undefined, () => LOW);
    await readBalance(key, 0);
    const low = aiSpendProblems([...name].map(([pid, n]) => ({ id: pid, name: n }))).find((p) => p.key === 'ai-balance:…Ijkl');
    assert.match(low?.text ?? '', /chiave di Dani Prova \(…Ijkl\) è quasi finito: restano 3,50 yuan/);
    assert.equal(low?.telegram, false, 'told on Telegram once, apart');
    await local({ method: 'DELETE', url: `/api/profiles/${id}/ai` });
  });
});
