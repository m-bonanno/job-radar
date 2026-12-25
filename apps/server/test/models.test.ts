import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statfsSync, truncateSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';

// The models of llama-server downloaded from the app: one file, or several parts in a folder with the model's name.
// A fake Hugging Face answers with tiny files; nothing leaves.
process.env.LLM_BASE_URL = 'http://127.0.0.1:8080/v1';
const dir = mkdtempSync(join(tmpdir(), 'job-radar-models-'));
process.env.MODELS_DIR = dir;

/** What the fake site serves, and how: `cut` closes the connection after so many bytes, `hang` never ends */
const site = new Map<string, { body: string; cut?: number; hang?: boolean }>();
const asked: { file: string; range: string | null }[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  const u = String(url);
  if (u.endsWith('/api/version')) return new Response('', { status: 404 });
  const file = /^https:\/\/huggingface\.co\/prova\/modello\/resolve\/abc\/(.+)$/.exec(u)?.[1];
  assert.ok(file, `no network in tests: ${u}`);
  const range = new Headers(init?.headers).get('range');
  asked.push({ file, range });
  const from = Number(/bytes=(\d+)-/.exec(range ?? '')?.[1] ?? 0);
  const { body, cut, hang } = site.get(file)!;
  const bytes = new TextEncoder().encode(body).slice(from, cut);
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      if (hang) init?.signal?.addEventListener('abort', () => controller.error(init.signal!.reason));
      // Later: what was already sent is read first
      else if (cut) setTimeout(() => controller.error(new TypeError('terminated')), 20);
      else controller.close();
    },
  }), { status: range ? 206 : 200 });
}) as typeof fetch;

const { CATALOG, cancelDownload, currentModel, modelsState, removeModel, selectModel, startDownload } = await import('../src/models.ts');
after(() => {
  globalThis.fetch = realFetch;
  rmSync(dir, { recursive: true, force: true });
});

const PARTS = ['prima parte', 'la seconda parte, più lunga', 'terza'];
const file = (name: string, body: string) => ({ file: name, bytes: Buffer.byteLength(body), sha256: createHash('sha256').update(body).digest('hex') });
const base = { repo: 'prova/modello', revision: 'abc', label: 'Prova', description: '', sizeGb: 0.1, ollama: null };
const partName = (i: number) => `Prova-Q4-0000${i + 1}-of-00003.gguf`;
CATALOG.push(
  { ...base, id: 'Prova-Q4', files: PARTS.map((body, i) => file(partName(i), body)) },
  { ...base, id: 'Prova-1', files: [file('Prova-1.gguf', 'un file solo')] },
);
const total = PARTS.reduce((sum, body) => sum + Buffer.byteLength(body), 0);
const folder = join(dir, 'Prova-Q4');

/** The download started and followed to its end: the error it stopped with, if any */
async function get(id: string): Promise<string | undefined> {
  assert.equal(await startDownload(id), undefined);
  for (;;) {
    const { download } = await modelsState();
    if (!download || download.error) return download?.error;
    await new Promise((r) => setTimeout(r, 5));
  }
}
const isInstalled = async (id: string) => (await modelsState()).models.find((m) => m.id === id)?.installed ?? false;

beforeEach(() => {
  for (const f of readdirSync(dir)) rmSync(join(dir, f), { recursive: true });
  site.clear();
  PARTS.forEach((body, i) => site.set(partName(i), { body }));
  site.set('Prova-1.gguf', { body: 'un file solo' });
  asked.length = 0;
});

describe('a model in several parts', () => {
  it('is downloaded part by part in a folder with its name, used, and removed whole', async () => {
    assert.equal(await get('Prova-Q4'), undefined);
    assert.deepEqual(readdirSync(folder).sort(), PARTS.map((_, i) => partName(i)));
    assert.deepEqual(PARTS.map((_, i) => readFileSync(join(folder, partName(i)), 'utf8')), PARTS);
    assert.ok(await isInstalled('Prova-Q4'));
    assert.ok(existsSync(join(dir, '.rescan')), 'llama-server is told to look again');
    assert.equal(currentModel(), 'Prova-Q4', 'the first model is used at once');
    writeFileSync(join(dir, 'Altro.gguf'), 'x');
    assert.equal(await selectModel('Altro'), undefined);
    assert.equal(await removeModel('Prova-Q4'), undefined);
    assert.deepEqual(readdirSync(dir).sort(), ['.rescan', 'Altro.gguf']);
  });

  it('goes on from where it stopped, without the parts it already has', async () => {
    site.set(partName(1), { body: PARTS[1]!, cut: 9 });
    assert.match((await get('Prova-Q4'))!, /^Download non riuscito/);
    assert.equal(await isInstalled('Prova-Q4'), false);
    const { download } = await modelsState();
    assert.deepEqual([download!.received, download!.total], [Buffer.byteLength(PARTS[0]!) + 9, total]);
    asked.length = 0;
    site.set(partName(1), { body: PARTS[1]! });
    assert.equal(await get('Prova-Q4'), undefined);
    assert.deepEqual(asked, [{ file: partName(1), range: 'bytes=9-' }, { file: partName(2), range: null }]);
    assert.equal(readFileSync(join(folder, partName(1)), 'utf8'), PARTS[1]);
  });

  it('throws away a damaged part only', async () => {
    site.set(partName(2), { body: 'TERZA' });
    assert.match((await get('Prova-Q4'))!, /danneggiato/);
    assert.deepEqual(readdirSync(`${folder}.part`).sort(), [partName(0), partName(1)]);
    assert.equal(await isInstalled('Prova-Q4'), false);
  });

  it('leaves nothing when cancelled', async () => {
    site.set(partName(1), { body: PARTS[1]!, hang: true });
    assert.equal(await startDownload('Prova-Q4'), undefined);
    while (asked.length < 2) await new Promise((r) => setTimeout(r, 5));
    cancelDownload();
    while ((await modelsState()).download) await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(readdirSync(dir), []);
  });

  it('is a model only with all its parts, and never while it downloads', async () => {
    const put = (name: string, parts: number[]) => {
      mkdirSync(join(dir, name));
      for (const i of parts) writeFileSync(join(dir, name, partName(i)), PARTS[i]!);
    };
    put('Prova-Q4', [0, 2]);
    put('Altro-Q4.part', [0, 1, 2]);
    put('A-mano', [0, 1, 2]);
    mkdirSync(join(dir, 'altra-cartella'));
    mkdirSync(join(dir, 'chiusa'));
    chmodSync(join(dir, 'chiusa'), 0);
    const { models } = await modelsState();
    assert.deepEqual(models.filter((m) => m.installed).map((m) => [m.id, m.custom]), [['A-mano', true]]);
    chmodSync(join(dir, 'chiusa'), 0o700);
  });
});

describe('the room a download needs', () => {
  /** Files that say they are 2 GB: they take no room on the disk */
  const big = (path: string) => {
    writeFileSync(path, '');
    truncateSync(path, 2e9);
  };

  it('is only for what is still missing, when one stopped halfway', async () => {
    const { bavail, bsize } = statfsSync(dir);
    // As big as the free space: with the 1 GB to spare it doesn't fit, unless 2 GB of it are here already
    const sizeGb = Math.round((bavail * bsize) / 1e8) / 10;
    CATALOG.push(
      { ...base, sizeGb, id: 'Grande-1', files: [file('Grande-1.gguf', 'un file solo')] },
      { ...base, sizeGb, id: 'Grande-Q4', files: PARTS.map((body, i) => file(partName(i), body)) },
    );
    try {
      for (const id of ['Grande-1', 'Grande-Q4']) assert.match((await startDownload(id))!, /^Spazio insufficiente: servono/, id);
      big(join(dir, 'Grande-1.gguf.part'));
      assert.match((await get('Grande-1'))!, /^Download non riuscito: file incompleto/, 'it goes on, and finds a file that isn\'t the model');
      mkdirSync(join(dir, 'Grande-Q4.part'));
      big(join(dir, 'Grande-Q4.part', partName(0)));
      assert.equal(await get('Grande-Q4'), undefined);
    } finally {
      CATALOG.splice(-2);
    }
  });
});

describe('a model in one file', () => {
  it('is downloaded beside the others, checked and resumed', async () => {
    site.set('Prova-1.gguf', { body: 'un file solo', cut: 4 });
    assert.match((await get('Prova-1'))!, /^Download non riuscito/);
    assert.deepEqual(readdirSync(dir), ['Prova-1.gguf.part']);
    site.set('Prova-1.gguf', { body: 'un file solo' });
    assert.equal(await get('Prova-1'), undefined);
    assert.equal(asked.at(-1)!.range, 'bytes=4-');
    assert.equal(readFileSync(join(dir, 'Prova-1.gguf'), 'utf8'), 'un file solo');
    assert.ok(await isInstalled('Prova-1'));
  });

  it('is checked without asking again when it was all there already', async () => {
    writeFileSync(join(dir, 'Prova-1.gguf.part'), 'un file solo');
    assert.equal(await get('Prova-1'), undefined);
    assert.deepEqual(asked, []);
    assert.ok(await isInstalled('Prova-1'));
  });
});
