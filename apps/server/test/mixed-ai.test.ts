import assert from 'node:assert/strict';
import { after, it } from 'node:test';

// Two people at home: one on the AI of this computer, which is down, one on DeepSeek, which works. The real scoring
// loop runs; DeepSeek and Telegram are fakes, and the loop's waits are cut short (and don't keep the test alive).
process.env.TZ = 'Europe/Rome';
const { fetch: realFetch, setTimeout: realTimeout, setInterval: realInterval } = globalThis;
const sent: { chat: string; text: string }[] = [];
globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  if (!String(url).startsWith('https://api.telegram.org/')) throw new TypeError('fetch failed');
  const body = JSON.parse(String(init?.body)) as { chat_id: string; text: string };
  sent.push({ chat: body.chat_id, text: body.text });
  return Response.json({ ok: true, result: { message_id: sent.length } });
}) as typeof fetch;
globalThis.setTimeout = ((fn: () => void, ms = 0) => realTimeout(fn, Math.min(ms, 5)).unref()) as typeof setTimeout;
globalThis.setInterval = ((fn: () => void, ms = 0) => realInterval(fn, ms).unref()) as typeof setInterval;
const alive = realInterval(() => undefined, 1000);
after(() => {
  clearInterval(alive);
  globalThis.fetch = realFetch;
});

const { config } = await import('../src/config.ts');
const db = await import('../src/db.ts');
const { deepseek } = await import('../src/deepseek.ts');
const { tellStopped } = await import('../src/health.ts');
const { llmDownSince, runScorer } = await import('../src/pipeline.ts');
const { saveProfile, validateProfile } = await import('../src/profiles.ts');
const { seal } = await import('../src/secretBox.ts');

const HOUR = 3_600_000;
const HERE = '-1001111111111';
const INTERNET = '-1002222222222';
const BOTH = '-1003333333333';
config.llm.model = 'own-server'; // chosen on this computer, and not answering
db.setSetting('secret:telegram.token', '123:fake');
for (const [id, chatId] of [['here', HERE], ['internet', INTERNET]] as const) join(id, chatId);
function join(id: string, chatId: string) {
  const p = validateProfile({
    id, name: id === 'here' ? 'Alex' : 'Bruna', location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 15, allowedPlaces: ['Rho'], allowRemote: false },
    tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: ['full-time'], shiftsOk: false,
    exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: true, minScore: 75, chatId },
  }, id);
  if (typeof p === 'string') throw new Error(p);
  saveProfile(p);
}
db.saveProfileAi('internet', 'deepseek', 'deepseek-flash', { sealed: seal(`sk-${'a'.repeat(32)}`), hint: '…aaaa' });
/** DeepSeek takes this long to answer */
let slow: Promise<void> | undefined;
deepseek.fetch = async () => {
  await slow;
  return Response.json({
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ roles: ['Altro'], reasons: [], redFlags: [], score: 40, track: 'main', trustNotes: [], trust: 80 }) } }],
    usage: {},
  });
};

const posting = (n: number, profileId: string) => {
  const { row } = db.upsertJob({
    source: 'freehire', sourceId: `m${n}`, title: `Segretario/a ${n}`, company: `Prova ${n} srl`, location: 'Rho',
    url: `https://example.com/${n}`, description: 'Lavoro di ufficio, tempo pieno. '.repeat(20),
  });
  db.createMatch(row.id, profileId, 'segretario', null);
  return row.id;
};
const until = async (done: () => boolean, what: string) => {
  for (let i = 0; i < 400 && !done(); i++) await new Promise((r) => realTimeout(r, 10));
  assert.ok(done(), what);
};

it('the AI of this computer down: its silence is counted while DeepSeek works, and only who uses it is told', async () => {
  posting(1, 'here');
  void runScorer();
  await until(() => llmDownSince() !== null, 'its silence is counted');
  const since = llmDownSince();
  const done = posting(2, 'internet');
  await until(() => db.getMatch(done, 'internet')?.status === 'scored', 'DeepSeek scores its posting');
  assert.equal(llmDownSince(), since, 'the other posting is still waiting');

  db.recordSourceRun('freehire', { found: 1, fresh: 1, ok: true });
  await tellStopped(Date.now() + 3 * HOUR);
  assert.deepEqual(sent.map((m) => m.chat), [HERE]);
  assert.match(sent[0]!.text, /^⚠️ Il radar è fermo da 3 ore/);

  // On one chat for both, whose radar it is
  await tellStopped();
  join('here', BOTH);
  join('internet', BOTH);
  await tellStopped(Date.now() + 3 * HOUR);
  assert.match(sent[1]!.text, /^<b>Alex<\/b> · ⚠️ Il radar è fermo da 3 ore/);
  assert.equal(sent.length, 2);

  // Its person chooses DeepSeek too: nothing waits for the AI of this computer any more, however long the queue
  slow = new Promise(() => {});
  posting(3, 'internet');
  db.saveProfileAi('here', 'deepseek', 'deepseek-flash', { sealed: seal(`sk-${'b'.repeat(32)}`), hint: '…bbbb' });
  await until(() => llmDownSince() === null, 'its silence no longer counts');
  assert.ok(db.pendingCount() > 0, 'with postings still to score');
});
