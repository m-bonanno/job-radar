import assert from 'node:assert/strict';
import type { ServerResponse } from 'node:http';
import { after, describe, it, mock } from 'node:test';

// Ollama as the AI server (llmServer.ts): recognised by its /api/version, asked through its own /api/chat, its
// models listed, downloaded, chosen and deleted from Impostazioni → Modello AI. A fake Ollama answers; nothing leaves.

process.env.LLM_BASE_URL = 'http://127.0.0.1:11434';

/** What the fake Ollama has and does */
const ollama = {
  up: true,
  /** What /api/version answers: Ollama's version, or another status (llama-server's 404, a proxy's 502) */
  version: 200,
  /** `cloud`: one of Ollama's cloud models, run on ollama.com */
  models: [] as { name: string; size: number; cloud?: true }[],
  chats: [] as Record<string, unknown>[],
  answers: [] as { content: string; done?: string }[],
  deleted: [] as string[],
  /** The lines of the next pulls, by model; a model missing here pulls until it is cancelled */
  pulls: new Map<string, string[]>(),
  /** Pulls the app gave up */
  aborted: [] as string[],
  /** What /api/embed was asked */
  embeds: [] as Record<string, unknown>[],
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Ollama's streamed lines, cut at odd places as a network does */
function stream(lines: string[], signal: AbortSignal | null | undefined, onAbort: () => void): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(lines.filter((l) => l !== 'DROP').map((l) => `${l}\n`).join(''));
  return new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
      // A connection that drops halfway, as undici reports it
      if (lines.at(-1) === 'DROP') controller.error(new TypeError('terminated'));
      else if (lines.length) controller.close();
      signal?.addEventListener('abort', () => {
        onAbort();
        controller.error(signal.reason);
      });
    },
  });
}

const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  const u = new URL(String(url));
  assert.equal(u.origin, 'http://127.0.0.1:11434', 'only the AI server is asked');
  if (!ollama.up) throw new TypeError('fetch failed');
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  switch (`${init?.method ?? 'GET'} ${u.pathname}`) {
    case 'GET /api/version':
      return ollama.version === 200 ? json({ version: '0.13.0' }) : new Response('', { status: ollama.version });
    case 'GET /api/tags':
      return json({
        models: ollama.models.map((m) => ({
          name: m.name, model: m.name, size: m.size, digest: 'x', details: {},
          ...(m.cloud && { remote_model: m.name.replace(/-cloud$/, ''), remote_host: 'https://ollama.com:443' }),
        })),
      });
    case 'POST /api/chat': {
      ollama.chats.push(body);
      if (!ollama.models.some((m) => m.name === body.model)) return json({ error: `model "${body.model}" not found, try pulling it first` }, 404);
      const answer = ollama.answers.shift() ?? { content: '{}' };
      return json({ model: body.model, message: { role: 'assistant', content: answer.content }, done: true, done_reason: answer.done ?? 'stop' });
    }
    case 'POST /api/pull': {
      const name = String(body.model);
      const lines = ollama.pulls.get(name) ?? [];
      if (lines.some((l) => l.includes('success'))) ollama.models.push({ name, size: 3.3e9 });
      return new Response(stream(lines, init?.signal, () => ollama.aborted.push(name)), { status: 200 });
    }
    case 'POST /api/embed':
      ollama.embeds.push(body);
      return json({ model: body.model, embeddings: (body.input as string[]).map((_, i) => [3, 4 + i]) });
    case 'DELETE /api/delete':
      ollama.deleted.push(String(body.model));
      ollama.models = ollama.models.filter((m) => m.name !== body.model);
      return new Response(null, { status: 200 });
  }
  throw new Error(`unexpected request: ${init?.method ?? 'GET'} ${u.pathname}`);
}) as typeof fetch;

const { askJson, LlmTransientError, llmHealthy } = await import('../src/scorer.ts');
const { llmServer, ollamaName, ollamaPull } = await import('../src/llmServer.ts');
const { aiSetup, comparerId, hostOs, OLLAMA_DOWN } = await import('../src/models.ts');
const { embed } = await import('../src/embeddings.ts');
const { addClient } = await import('../src/events.ts');
const { db, getSetting, setSetting } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { buildApp } = await import('../src/app.ts');
type ModelsState = import('../../../shared/types.ts').ModelsState;
type Status = import('../../../shared/types.ts').Status;

const app = await buildApp();
after(async () => {
  await app.close();
  globalThis.fetch = realFetch;
});

const call = (method: 'GET' | 'POST', url: string, body?: unknown) => app.inject({
  method, url, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' }, ...(body !== undefined && { payload: body as object }),
});
const models = async () => (await call('GET', '/api/models')).json<ModelsState>();

/** Until the download running in the background has finished, one way or the other */
async function downloaded(): Promise<ModelsState> {
  for (let i = 0; i < 100; i++) {
    const state = await models();
    if (!state.download || state.download.error) return state;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('the download never ended');
}

/** The live events an open page gets while `work` goes on */
async function heardDuring(work: () => Promise<unknown>): Promise<string[]> {
  const heard: string[] = [];
  let close = () => {};
  const page = {
    writeHead: () => page,
    write: (chunk: string) => {
      const event = /^event: (\w+)\n/.exec(chunk);
      if (event) heard.push(event[1]!);
      return true;
    },
    on: (event: string, stop: () => void) => {
      if (event === 'close') close = stop;
      return page;
    },
  };
  addClient(page as unknown as ServerResponse);
  await work();
  close();
  return heard;
}

describe('Ollama as the AI server', () => {
  const schema = { type: 'object', properties: { a: { type: 'integer' } } };

  it('uses none of Ollama\'s own models unless chosen, and never lists its cloud ones', async () => {
    // Anything may be there: another family, an embedding model, a model run on ollama.com (the CV would leave the PC)
    ollama.models = [{ name: 'llama3.1:8b', size: 4.92e9 }, { name: 'deepseek-v3.1:671b-cloud', size: 384, cloud: true }];
    assert.equal(await llmHealthy(), false);
    assert.equal(getSetting('llm:server'), 'ollama', 'remembered for the next start');
    const state = await models();
    assert.equal(state.current, null);
    assert.deepEqual(state.models.filter((m) => m.custom).map((m) => m.id), ['llama3.1:8b']);
    ollama.models = [];
  });

  it('is ready only with the chosen model, and is asked through its own API: the context set, thinking off', async () => {
    assert.equal(await llmHealthy(), false, 'no model yet');
    ollama.models = [{ name: 'qwen3.5:9b-q4_K_M', size: 6.6e9 }];
    // As the app does before any work
    assert.equal(await llmHealthy(), true);
    ollama.answers = [{ content: '{"a":1}' }];
    assert.deepEqual(await askJson('Sistema', 'Domanda', 'prova', schema, 300), { a: 1 });
    assert.deepEqual(ollama.chats.at(-1), {
      model: 'qwen3.5:9b-q4_K_M',
      messages: [{ role: 'system', content: 'Sistema' }, { role: 'user', content: 'Domanda' }],
      stream: false,
      think: false,
      // A prompt too long is an error, as with llama-server, not cut without a word
      truncate: false,
      shift: false,
      format: schema,
      // Ollama's default context, 4096 tokens, would cut the prompts without saying so: as llama-server's -c
      options: { temperature: 0, num_predict: 300, num_ctx: 8192 },
    });
  });

  it('finds LLM_MODEL however it is written: without its tag, with the registry\'s name', async () => {
    assert.equal(ollamaName('qwen3.5'), 'qwen3.5:latest');
    assert.equal(ollamaName('registry.ollama.ai/library/qwen3.5'), 'qwen3.5:latest');
    assert.equal(ollamaName('hf.co/unsloth/Qwen3.5-9B-GGUF:Q5_K_M'), 'hf.co/unsloth/Qwen3.5-9B-GGUF:Q5_K_M');
    ollama.models.push({ name: 'qwen3.5:latest', size: 6.6e9 });
    config.llm.model = 'registry.ollama.ai/library/qwen3.5';
    try {
      assert.equal(await llmHealthy(), true);
    } finally {
      config.llm.model = 'local';
      ollama.models.pop();
    }
  });

  it('asks a cut-off answer again with more room, and waits for a model Ollama has lost', async () => {
    ollama.answers = [{ content: '{"a":', done: 'length' }, { content: '{"a":2}' }];
    assert.deepEqual(await askJson('s', 'u', 'prova', schema, 300), { a: 2 });
    assert.equal((ollama.chats.at(-1)!.options as { num_predict: number }).num_predict, 450);

    const kept = ollama.models;
    ollama.models = [];
    await assert.rejects(askJson('s', 'u', 'prova', schema), (err: Error) =>
      err instanceof LlmTransientError && /modello AI non disponibile: .*not found/.test(err.message));
    ollama.models = kept;
  });

  it('lists the catalog by Ollama\'s names and the models downloaded by hand, with no free space to show', async () => {
    ollama.models.push({ name: 'llama3.1:8b', size: 4.92e9 });
    const state = await models();
    assert.equal(state.server, 'ollama');
    assert.equal(state.freeGb, null);
    assert.deepEqual(state.models.map((m) => [m.id, m.sizeGb, m.installed]), [
      ['qwen3.5:4b-q4_K_M', 3.3, false],
      ['qwen3.5:9b-q4_K_M', 6.6, true],
      ['qwen3.5:9b-q8_0', 10, false],
      ['qwen3.5:27b-q4_K_M', 17, false],
      ['llama3.1:8b', 4.9, true],
    ]);
    assert.deepEqual(state.models.at(-1), {
      id: 'llama3.1:8b', label: 'llama3.1:8b', description: 'Scaricato a mano in Ollama.', sizeGb: 4.9, installed: true, custom: true,
    });
    assert.equal(state.current, 'qwen3.5:9b-q4_K_M', 'the recommended one before one downloaded by hand');
  });

  it('chooses a model as Ollama\'s choice, leaving llama-server\'s alone, and deletes only the catalog\'s', async () => {
    const chosen = await call('POST', '/api/models/select', { id: 'llama3.1:8b' });
    assert.equal(chosen.json<ModelsState>().current, 'llama3.1:8b');
    assert.equal(getSetting('llm:model:ollama'), 'llama3.1:8b');
    assert.equal(getSetting('llm:model'), undefined);
    const inUse = await call('POST', '/api/models/remove', { id: 'llama3.1:8b' });
    assert.equal(inUse.statusCode, 400);
    assert.equal(inUse.json<{ error: string }>().error, 'Prima scegli un altro modello da usare');
    await call('POST', '/api/models/select', { id: 'qwen3.5:9b-q4_K_M' });
    // Ollama's library is shared with other programs
    const theirs = await call('POST', '/api/models/remove', { id: 'llama3.1:8b' });
    assert.equal(theirs.statusCode, 400);
    assert.equal(theirs.json<{ error: string }>().error, 'Questo modello si elimina da Ollama, non da qui');
    assert.deepEqual(ollama.deleted, []);
  });

  it('has the comparing model under Ollama\'s name, asked through /api/embed on the processor, never as the AI', async () => {
    ollama.models.push({ name: 'qwen3-embedding:0.6b', size: 0.64e9 });
    const state = await models();
    assert.deepEqual([state.comparer?.id, state.comparer?.installed, state.comparer?.sizeGb], ['qwen3-embedding:0.6b', true, 0.6]);
    assert.ok(!state.models.some((m) => m.id === 'qwen3-embedding:0.6b'), 'not among the AI\'s models');
    const [vector] = await embed(['Commesso/a']);
    assert.deepEqual(ollama.embeds.at(-1), { model: 'qwen3-embedding:0.6b', input: ['Commesso/a'], truncate: true, options: { num_gpu: 0 } });
    assert.deepEqual([...vector!], [0.6000000238418579, 0.800000011920929]);
    ollama.models = ollama.models.filter((m) => m.name !== 'qwen3-embedding:0.6b');
  });

  it('has Ollama download a model, with its progress, and says why one failed', async () => {
    const lines = [
      '{"status":"pulling manifest"}',
      '{"status":"pulling a1","digest":"sha256:a1","total":3000000000,"completed":1500000000}',
      '{"status":"pulling a1","digest":"sha256:a1","total":3000000000,"completed":3000000000}',
      '{"status":"pulling b2","digest":"sha256:b2","total":300000000,"completed":300000000}',
      '{"status":"verifying sha256 digest"}',
      '{"status":"success"}',
    ];
    // The bytes of all the parts together
    ollama.pulls.set('prova:1b', lines);
    const progress: number[][] = [];
    await ollamaPull('prova:1b', (received, total) => progress.push([received, total]), new AbortController().signal);
    assert.deepEqual(progress, [[1.5e9, 3e9], [3e9, 3e9], [3.3e9, 3.3e9]]);
    ollama.models = ollama.models.filter((m) => m.name !== 'prova:1b');
    // A pull that ends without «success», or whose connection drops, didn't finish: said in Italian
    for (const cut of [lines.slice(0, 2), [...lines.slice(0, 2), 'DROP']]) {
      ollama.pulls.set('prova:1b', cut);
      await assert.rejects(ollamaPull('prova:1b', () => undefined, new AbortController().signal), /^Error: Ollama ha interrotto il download$/);
    }

    ollama.pulls.set('qwen3.5:4b-q4_K_M', lines);
    const started = await call('POST', '/api/models/download', { id: 'qwen3.5:4b-q4_K_M' });
    assert.equal(started.statusCode, 200);
    const state = await downloaded();
    assert.equal(state.download, null);
    assert.equal(state.models.find((m) => m.id === 'qwen3.5:4b-q4_K_M')?.installed, true);
    assert.equal(state.current, 'qwen3.5:9b-q4_K_M', 'not the first model: the one in use stays');
    const removed = await call('POST', '/api/models/remove', { id: 'qwen3.5:4b-q4_K_M' });
    assert.deepEqual(ollama.deleted, ['qwen3.5:4b-q4_K_M']);
    assert.equal(removed.json<ModelsState>().models.find((m) => m.id === 'qwen3.5:4b-q4_K_M')?.installed, false);

    ollama.pulls.set('qwen3.5:27b-q4_K_M', ['{"status":"pulling manifest"}', '{"error":"pull model manifest: file does not exist"}']);
    await call('POST', '/api/models/download', { id: 'qwen3.5:27b-q4_K_M' });
    const failed = await downloaded();
    assert.deepEqual(failed.download, {
      id: 'qwen3.5:27b-q4_K_M', received: 0, total: 17e9, error: 'Download non riuscito: pull model manifest: file does not exist',
    });
  });

  it('stops a download on «Annulla» (Ollama keeps what it got for the next time)', async () => {
    await call('POST', '/api/models/download', { id: 'qwen3.5:9b-q8_0' });
    assert.equal((await models()).download?.id, 'qwen3.5:9b-q8_0');
    const cancelled = await call('POST', '/api/models/cancel');
    assert.equal(cancelled.statusCode, 200);
    assert.equal((await downloaded()).download, null);
    assert.deepEqual(ollama.aborted, ['qwen3.5:9b-q8_0']);
  });

  it('tells the open pages when the AI may be ready: a download over, however it went, or a model chosen (#315)', async () => {
    const download = (id: string, then?: () => Promise<unknown>) => heardDuring(async () => {
      await call('POST', '/api/models/download', { id });
      await then?.();
      await downloaded();
    });
    ollama.pulls.set('qwen3.5:4b-q4_K_M', ['{"status":"success"}']);
    assert.deepEqual(await download('qwen3.5:4b-q4_K_M'), ['status']);
    ollama.pulls.set('qwen3.5:27b-q4_K_M', ['{"error":"file does not exist"}']);
    assert.deepEqual(await download('qwen3.5:27b-q4_K_M'), ['status'], 'failed');
    assert.deepEqual(await download('qwen3.5:9b-q8_0', () => call('POST', '/api/models/cancel')), ['status'], 'cancelled');
    const chosen = await heardDuring(() => call('POST', '/api/models/select', { id: 'qwen3.5:9b-q4_K_M' }));
    assert.ok(chosen.includes('status'));
    await call('POST', '/api/models/remove', { id: 'qwen3.5:4b-q4_K_M' });
  });

  it('when Ollama is off (not installed yet, or not open): not ready, and Modello AI says so, for its install steps', async () => {
    const before = await models();
    ollama.up = false;
    try {
      assert.equal(await llmHealthy(), false);
      const r = await call('GET', '/api/models');
      assert.equal(r.statusCode, 200);
      const state = r.json<ModelsState>();
      // It answered before (the tests above): installed, now closed
      assert.deepEqual({ ...state, os: undefined }, {
        server: 'ollama', off: true, answered: true, os: undefined, models: [], current: null, aiOff: false, comparer: null, download: null, freeGb: null,
        ownAi: false,
      });
      assert.ok([null, 'windows', 'mac', 'linux'].includes(state.os));
      // The actions can't be done: they say why; «Annulla» has nothing to stop and shows the page as it is
      for (const [url, body] of [['/api/models/download', { id: 'qwen3.5:9b-q8_0' }], ['/api/models/select', { id: 'qwen3.5:9b-q8_0' }],
        ['/api/models/remove', { id: 'qwen3.5:9b-q8_0' }]] as const) {
        const r = await call('POST', url, body);
        assert.equal(r.statusCode, 503, url);
        assert.equal(r.json<{ error: string }>().error, OLLAMA_DOWN, url);
      }
      const cancel = await call('POST', '/api/models/cancel');
      assert.deepEqual([cancel.statusCode, cancel.json<ModelsState>().off], [200, true]);
      // Never answered here (a new install, Ollama not installed yet)
      const seen = getSetting('llm:server');
      db.prepare("DELETE FROM settings WHERE key = 'llm:server'").run();
      assert.equal((await models()).answered, false);
      setSetting('llm:server', seen!);
    } finally {
      ollama.up = true;
    }
    // Open again: «Riprova» finds it at once
    const back = await models();
    assert.equal(back.off, false);
    assert.equal(back.current, before.current);
    assert.deepEqual(back.models, before.models);
  });

  it('keeps a download that was running when Ollama went off, so the page can stop it', async () => {
    await call('POST', '/api/models/download', { id: 'qwen3.5:9b-q8_0' });
    ollama.up = false;
    try {
      const state = await models();
      assert.deepEqual([state.off, state.download?.id, state.download?.error], [true, 'qwen3.5:9b-q8_0', undefined]);
      ollama.aborted = [];
      const cancelled = await call('POST', '/api/models/cancel');
      assert.equal(cancelled.statusCode, 200);
      const after = await downloaded();
      assert.deepEqual([after.off, after.download], [true, null]);
      assert.deepEqual(ollama.aborted, ['qwen3.5:9b-q8_0']);
    } finally {
      ollama.up = true;
    }
  });

  it('names the system for the install steps, none inside another (Docker on a Mac runs Linux; WSL)', () => {
    assert.deepEqual(
      (['win32', 'darwin', 'linux', 'freebsd'] as const).map((p) => hostOs(p, false)),
      ['windows', 'mac', 'linux', null],
    );
    assert.equal(hostOs('linux', true), null);
    assert.equal(hostOs('darwin', true), null);
  });

  it('tells an AI still to install apart from one that is down, for Stato and the header', async () => {
    const saved = ollama.models;
    const seen = getSetting('llm:server');
    try {
      // Never answered here: Ollama is still to install (or was never opened)
      ollama.up = false;
      db.prepare("DELETE FROM settings WHERE key = 'llm:server'").run();
      assert.equal(await aiSetup(), 'no-ollama');
      const status = (await call('GET', '/api/status')).json<Status>();
      assert.deepEqual([status.llm.setup, status.llm.model, status.llm.healthy], ['no-ollama', null, false]);
      // It answered once: now it is only closed, which is a breakdown («Non risponde»), not a step
      setSetting('llm:server', 'ollama');
      assert.equal(await aiSetup(), null);
      // Open, with no model to evaluate with: the comparing model doesn't count
      ollama.up = true;
      ollama.models = [{ name: comparerId(), size: 6.4e8 }];
      assert.equal(await aiSetup(), 'no-model');
      ollama.models = [{ name: 'qwen3.5:9b-q8_0', size: 1.1e10 }];
      assert.equal(await aiSetup(), null);
    } finally {
      ollama.up = true;
      ollama.models = saved;
      setSetting('llm:server', seen!);
    }
  });

  it('lists the profiles with no AI at all: nothing installed here and none on the internet chosen (#225)', async () => {
    const { saveProfile, validateProfile } = await import('../src/profiles.ts');
    const { clearProfileAi, saveProfileAi } = await import('../src/db.ts');
    for (const id of ['senza-ai', 'con-claude']) {
      const p = validateProfile({
        id, name: 'Alex', location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 15, allowedPlaces: [], allowRemote: false },
        tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: [], shiftsOk: false,
        exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: false, minScore: 75 },
      }, id);
      if (typeof p === 'string') throw new Error(p);
      saveProfile(p);
    }
    // Claude chosen: it has an AI, even while its key doesn't work
    saveProfileAi('con-claude', 'anthropic', 'claude-haiku-5-5', 'household');
    const noAi = async () => (await call('GET', '/api/status')).json<Status>().llm.noAi;
    const saved = ollama.models;
    const seen = getSetting('llm:server');
    try {
      ollama.up = false;
      db.prepare("DELETE FROM settings WHERE key = 'llm:server'").run();
      assert.deepEqual(await noAi(), ['senza-ai']);
      // Installed once, only closed now: its postings wait for it, folded as before
      setSetting('llm:server', 'ollama');
      assert.deepEqual(await noAi(), []);
      // Open, with no model to evaluate with
      ollama.up = true;
      ollama.models = [];
      assert.deepEqual(await noAi(), ['senza-ai']);
      ollama.models = [{ name: 'qwen3.5:9b-q8_0', size: 1.1e10 }];
      assert.deepEqual(await noAi(), []);
    } finally {
      ollama.up = true;
      ollama.models = saved;
      setSetting('llm:server', seen!);
      clearProfileAi('con-claude');
      db.prepare("DELETE FROM profiles WHERE id IN ('senza-ai', 'con-claude')").run();
    }
  });

  it('is still Ollama at the next start while Ollama is off, and on Ollama\'s port before it ever answered', async () => {
    ollama.up = false;
    try {
      // A new start: the module afresh, the same database
      const fresh = (tag: string) => import(`../src/llmServer.ts?${tag}`) as Promise<typeof import('../src/llmServer.ts')>;
      assert.equal(await (await fresh('restart')).llmServer(), 'ollama');
      db.prepare("DELETE FROM settings WHERE key = 'llm:server'").run();
      assert.equal(await (await fresh('first')).llmServer(), 'ollama', 'port 11434');
    } finally {
      ollama.up = true;
    }
  });

  it('is asked again once a minute: a server that is down, or a proxy\'s 502, keeps what it was; another one is seen', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
      ollama.up = false;
      mock.timers.tick(61_000);
      assert.equal(await llmServer(), 'ollama', 'down: still Ollama, and asked again next time');
      ollama.up = true;
      ollama.version = 502;
      assert.equal(await llmServer(), 'ollama', 'a proxy in front of Ollama that is down');
      ollama.version = 404;
      assert.equal(await llmServer(), 'openai', 'llama-server in its place');
      ollama.version = 200;
      assert.equal(await llmServer(), 'openai', 'then not before a minute');
      mock.timers.tick(61_000);
      assert.equal(await llmServer(), 'ollama');
    } finally {
      mock.timers.reset();
    }
  });
});
