import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

// How long this computer takes for a posting (#370), timed on an invented one. The AI is a small Node program: with the
// graphics card it fails, as with an old driver, or answers (the file `card`); on the processor alone it always answers.
const dir = mkdtempSync(join(tmpdir(), 'job-radar-trial-'));
const seen = join(dir, 'seen.jsonl');
const card = join(dir, 'card');
const program = join(dir, 'job-radar-ai');
writeFileSync(program, `#!${process.execPath}
const { appendFileSync, existsSync } = require('node:fs');
const args = process.argv.slice(2);
if (args.includes('--list-devices')) {
  console.log('ggml_vulkan: 0 = Prova (driver) | uma: 1 | fp16: 1\\nAvailable devices:\\n  Vulkan0: Prova (8188 MiB, 8000 MiB free)');
  process.exit();
}
const alone = args.join(' ').includes('--device none');
require('node:http').createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  if (!req.url.endsWith('/chat/completions')) return res.end('{"data":[]}');
  appendFileSync(${JSON.stringify(seen)}, JSON.stringify({ alone, model: JSON.parse(body).model, text: JSON.parse(body).messages[1].content }) + '\\n');
  if (!alone && !existsSync(${JSON.stringify(card)})) return res.writeHead(500).end('the card stopped');
  setTimeout(() => res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '{"score":70,"trust":80}' } }] })), 20);
}).listen(Number(args[args.indexOf('--port') + 1]), '127.0.0.1');
`);
chmodSync(program, 0o755);
process.env.MODELS_DIR = join(dir, 'models');
mkdirSync(process.env.MODELS_DIR);
for (const model of ['Uno', 'Due']) writeFileSync(join(process.env.MODELS_DIR, `${model}.gguf`), '');
process.env.JOB_RADAR_AI = program;

const { config } = await import('../src/config.ts');
const models = await import('../src/models.ts');
const { tryModel, trialDue } = await import('../src/trial.ts');
const { msPerPosting, noteSpeed, onProcessor } = await import('../src/speed.ts');
const { llmHealthy } = await import('../src/scorer.ts');
const { saveProfile } = await import('../src/profiles.ts');

type Asked = { alone: boolean; model: string; text: string };
const asked = (): Asked[] => readFileSync(seen, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Asked);

describe('how long this computer takes for a posting', () => {
  before(async () => {
    assert.equal(await models.selectModel('Uno'), undefined);
    await models.startOwnAi();
  });
  after(() => {
    process.kill((JSON.parse(readFileSync(join(config.dataDir, 'ai-engine.json'), 'utf8')) as { pid: number }).pid, 'SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  });

  it('is not asked while nobody uses the AI', () => {
    assert.equal(trialDue(), false);
    saveProfile({
      id: 'demo', name: 'Alex Rossi', location: { label: 'Bologna', searchWhere: 'Bologna', radiusKm: 20, allowedPlaces: ['bologna'], allowRemote: true },
      tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segreteria'] }], hours: [], shiftsOk: true, exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: false, minScore: 70 },
    });
    assert.equal(trialDue(), true);
  });

  it('goes to the processor alone when the graphics card does not work', async () => {
    await tryModel();
    assert.ok(msPerPosting('Uno')! >= 40, 'the details and the score, 20 ms each');
    assert.equal(onProcessor('Uno'), true);
    assert.equal(trialDue(), false);
    const last = asked().slice(-4);
    assert.deepEqual(last.map((a) => a.alone), [true, true, true, true]);
    // Two postings, so that the second is read as a new one
    assert.notEqual(last[1]!.text, last[3]!.text);
  });

  it('is asked again for another model, with the card first', async () => {
    writeFileSync(card, '');
    assert.equal(await models.selectModel('Due'), undefined);
    assert.equal(msPerPosting('Due'), null);
    await tryModel();
    assert.equal(asked().at(-1)!.alone, false);
    assert.equal(onProcessor('Due'), false);
    assert.ok(msPerPosting('Due')! >= 40);
    assert.equal(msPerPosting('Uno'), null, 'kept for the model in use');
  });

  it('follows the real postings once they are more', () => {
    for (let i = 0; i < 4; i++) noteSpeed('Due', 90_000);
    assert.equal(msPerPosting('Due'), 90_000);
  });

  it('has nothing to ask with the AI off, until a model is chosen again', async () => {
    assert.equal(await llmHealthy(), true);
    models.turnAiOff();
    assert.equal(await models.aiSetup(), 'off');
    assert.equal(await llmHealthy(), false);
    assert.equal((await models.modelsState()).current, null);
    assert.equal(await models.selectModel('Due'), undefined);
    assert.equal(await models.aiSetup(), null);
    assert.equal((await models.modelsState()).current, 'Due');
    assert.equal(await llmHealthy(), true);
  });
});
