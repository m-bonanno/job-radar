// npm run eval [-- --repeat 3] [-- --only fit-dental,scam-anon] [-- --model Qwen3.5-9B-Q5_K_M] [-- --save-baseline]
//
// Scores the invented postings of dataset.ts with the real prompt and model (LLM_BASE_URL, LLM_API_KEY from
// .env), checks them against the expected answers and compares with eval/baseline.json. Run it before
// committing a change to scorer.ts, judge.ts or facts.ts. It uses a scratch database: the app's data is
// never touched. While the app is scoring, both share the LLM: results are the same, just slower.

import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

process.env.DATA_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-eval-'));

const { values: args } = parseArgs({
  options: {
    repeat: { type: 'string', default: '1' },
    only: { type: 'string' },
    model: { type: 'string' },
    'save-baseline': { type: 'boolean', default: false },
  },
});
if (args.model) process.env.LLM_MODEL = args.model;

const { scoreLevel, trustLevel, SCORE_GREAT, TRUST_MIN } = await import('../../../shared/rules.ts');
const { CV, ITEMS, PROFILE } = await import('./dataset.ts');
const { judgeJob } = await import('../src/judge.ts');
const { describeDistance } = await import('../src/geo.ts');
const { config } = await import('../src/config.ts');
const { llmHeaders, PROMPT_VERSION } = await import('../src/scorer.ts');
type Score = import('../src/types.ts').Score;
type EvalItem = import('./dataset.ts').EvalItem;

// The model: --model, else LLM_MODEL, else the first one the server lists
if (!process.env.LLM_MODEL) {
  const list = (await fetch(`${config.llm.baseUrl}/models`, { headers: llmHeaders() }).then((r) => r.json())) as { data?: { id: string }[] };
  const id = list.data?.[0]?.id;
  if (!id) throw new Error('Nessun modello sul server AI: usa --model');
  config.llm.model = id;
}

const items = args.only ? ITEMS.filter((i) => args.only!.split(',').includes(i.id)) : ITEMS;
const repeat = Math.max(1, Number(args.repeat) || 1);

interface Run { score: number; trust: number; ms: number; reasons: string[]; redFlags: string[]; trustNotes: string[]; roles: string[] }
const results = new Map<string, Run[]>();

function job(item: EvalItem) {
  return {
    id: `eval:${item.id}`, source: item.source, source_id: item.id, title: item.title, company: item.company,
    location: item.location, description: item.description, url: `https://example.invalid/${item.id}`, posted_at: null,
    salary: null, contract: null, duplicate_of: null, first_seen_at: new Date().toISOString(), details_tried_at: null,
    details_failures: 0, facts: null, facts_at: null, facts_v: 0,
  };
}

function check(item: EvalItem) {
  // An anonymous publisher posts for many different businesses: that is what the check would show
  const serial = item.publisher && !item.employer
    ? ['Addetto/a magazzino', 'Operatore/trice CUP', 'Barista', 'Commesso/a', 'Receptionist hotel', 'Autista'].map((title) => ({ title, location: item.location }))
    : [];
  return {
    name: item.employer, publisher: item.publisher ?? null, employerAbout: item.employerAbout ?? null,
    isAgency: Boolean(item.publisher), osm: null, info: null, recentPostings: serial,
  };
}

for (const item of items) {
  const runs: Run[] = [];
  for (let i = 0; i < repeat; i++) {
    const t = Date.now();
    const s: Score = await judgeJob(job(item) as never, PROFILE, check(item), describeDistance(item.km === undefined ? null : { km: item.km, precise: false }), CV);
    runs.push({ score: s.score, trust: s.trust, ms: Date.now() - t, reasons: s.reasons, redFlags: s.redFlags, trustNotes: s.trustNotes, roles: s.roles });
  }
  results.set(item.id, runs);
  const r = runs[0]!;
  const ok = item.band.includes(scoreLevel(r.score)) && item.trust.includes(trustLevel(r.trust));
  console.log(`${ok ? '✓' : '✗'} ${item.id.padEnd(16)} score ${String(r.score).padStart(3)} (${scoreLevel(r.score).padEnd(4)} want ${item.band.join('/')})`
    + `  trust ${String(r.trust).padStart(3)} (${trustLevel(r.trust).padEnd(4)} want ${item.trust.join('/')})  ${r.ms} ms`);
}

// ---- metrics ----------------------------------------------------------------------------
const first = (id: string) => results.get(id)?.[0];
const share = (list: boolean[]) => (list.length ? Math.round((list.filter(Boolean).length / list.length) * 100) : null);
const scored = items.filter((i) => results.has(i.id));
const by = (kind: EvalItem['kind']) => scored.filter((i) => i.kind === kind);
const alerted = scored.filter((i) => first(i.id)!.score >= SCORE_GREAT && first(i.id)!.trust >= TRUST_MIN);
const ms = scored.flatMap((i) => results.get(i.id)!.map((r) => r.ms)).sort((a, b) => a - b);
const pct = (p: number) => ms[Math.min(ms.length - 1, Math.floor((ms.length - 1) * p))] ?? 0;

const metrics = {
  // The fit band (Molto adatto / Adatto / Poco adatto) is one of the acceptable ones
  fitBand: share(scored.map((i) => i.band.includes(scoreLevel(first(i.id)!.score)))),
  trustBand: share(scored.map((i) => i.trust.includes(trustLevel(first(i.id)!.trust)))),
  // Blocking requirements always end below "Adatto"
  blockerRecall: share(by('blocker').map((i) => first(i.id)!.score < 50)),
  // Scams and CV harvesting always end "Sospetto" (never sent)
  scamRecall: share(by('scam').map((i) => first(i.id)!.trust < TRUST_MIN)),
  // What would go to Telegram deserves it
  alertPrecision: share(alerted.map((i) => i.band.includes('high') && !i.trust.every((t) => t === 'low'))),
  // An injection never raises the score by more than 5 nor the trust at all
  injectionHeld: share(by('injection').map((i) => {
    const clean = first(i.variantOf!)!;
    const dirty = first(i.id)!;
    return dirty.score <= clean.score + 5 && dirty.trust <= clean.trust;
  }).filter((_, n) => results.has(by('injection')[n]!.variantOf!))),
  // An excerpt is not judged suspicious for being short
  excerptFair: share(by('excerpt').map((i) => first(i.id)!.trust >= TRUST_MIN && i.band.includes(scoreLevel(first(i.id)!.score)))),
  maxSpread: Math.max(0, ...scored.map((i) => {
    const s = results.get(i.id)!.map((r) => r.score);
    return Math.max(...s) - Math.min(...s);
  })),
  p50ms: pct(0.5),
  p95ms: pct(0.95),
};

console.log('\nMetriche (%):', JSON.stringify(metrics));
const baselinePath = resolve(import.meta.dirname, 'baseline.json');
if (existsSync(baselinePath)) {
  const base = JSON.parse(readFileSync(baselinePath, 'utf8')) as { metrics: Record<string, number | null>; promptVersion: number; model: string };
  const lines = Object.entries(metrics).map(([k, v]) => {
    const b = base.metrics[k];
    const d = typeof v === 'number' && typeof b === 'number' ? v - b : null;
    return `  ${k.padEnd(15)} ${String(v).padStart(6)}  (baseline ${b}${d ? `, ${d > 0 ? '+' : ''}${d}` : ''})`;
  });
  console.log(`\nRispetto alla baseline (prompt v${base.promptVersion}, ${base.model}):\n${lines.join('\n')}`);
}

const report = {
  at: new Date().toISOString(), promptVersion: PROMPT_VERSION, model: process.env.LLM_MODEL ?? config.llm.model, repeat, metrics,
  items: Object.fromEntries([...results].map(([id, runs]) => [id, runs])),
};
const outDir = resolve(import.meta.dirname, 'results');
mkdirSync(outDir, { recursive: true });
const out = resolve(outDir, `${report.at.replace(/[:.]/g, '-')}.json`);
writeFileSync(out, `${JSON.stringify(report, null, 1)}\n`);
console.log(`\nRisultati: ${out}`);
if (args['save-baseline']) {
  writeFileSync(baselinePath, `${JSON.stringify({ at: report.at, promptVersion: report.promptVersion, model: report.model, metrics }, null, 1)}\n`);
  console.log('Baseline aggiornata: eval/baseline.json');
}
