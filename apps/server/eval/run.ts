// npm run eval [-- --repeat 3] [-- --only fit-dental,scam-anon] [-- --model Qwen3.5-9B-Q5_K_M] [-- --save-baseline]
// npm run eval -- --cloud claude-haiku-5-5   (the AI on the internet, with ANTHROPIC_API_KEY: it costs money)
// npm run eval -- --cloud deepseek-flash     (DeepSeek, with DEEPSEEK_API_KEY: it costs money too)
//
// Scores the invented postings of dataset.ts with the real prompt and model (LLM_BASE_URL, LLM_API_KEY from
// .env), checks them against the expected answers and compares with eval/baseline.json; also reads the facts of
// some of them and sums up three company lookups. Run it before committing a change to scorer.ts, judge.ts,
// rater.ts, facts.ts or the company summary. It uses a scratch database: the app's data is never touched. While
// the app is scoring, both share the LLM: results are the same, just slower. A full run below the baseline on
// any quality metric exits with 1.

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
    cloud: { type: 'string' },
    'save-baseline': { type: 'boolean', default: false },
  },
});
if (args.model) process.env.LLM_MODEL = args.model;

const { scoreLevel, trustLevelOf, SCORE_GREAT, TRUST_MIN } = await import('../../../shared/rules.ts');
const { ABOUT_ITEMS, CV, ITEMS, PROFILE } = await import('./dataset.ts');
const { judgeJob } = await import('../src/judge.ts');
const { extractFacts } = await import('../src/facts.ts');
const { summarize } = await import('../src/about.ts');
const { describeDistance } = await import('../src/geo.ts');
const { config } = await import('../src/config.ts');
const { askTaste, llmHeaders, PROMPT_VERSION, sendEveryRequestTo, TASTE_CEILING } = await import('../src/scorer.ts');
const { cloudModel } = await import('../../../shared/cloudAi.ts');
const { aiUsageOf } = await import('../src/db.ts');
type Score = import('../src/types.ts').Score;
type EvalItem = import('./dataset.ts').EvalItem;
type JobRow = import('../src/db.ts').JobRow;
type JobFacts = import('../../../shared/types.ts').JobFacts;

const { llmServer, ollamaModels } = await import('../src/llmServer.ts');
const { COMPARER } = await import('../src/models.ts');

// --cloud: a model on the internet, with the key in ANTHROPIC_API_KEY or DEEPSEEK_API_KEY, after its company (each
// run costs money: see the cost at the end).
// Its results are compared with its own baseline (baseline-<model>.json) once saved, until then with the local one.
if (args.cloud) {
  const chosen = cloudModel(args.cloud);
  if (!chosen) throw new Error(`Modello sconosciuto: ${args.cloud} (vedi CLOUD_MODELS in shared/cloudAi.ts)`);
  const variable = chosen.provider === 'deepseek' ? 'DEEPSEEK_API_KEY' : 'ANTHROPIC_API_KEY';
  const key = process.env[variable];
  if (!key) throw new Error(`Manca ${variable}: la chiave della tua API ${chosen.provider === 'deepseek' ? 'DeepSeek' : 'Anthropic'}`);
  sendEveryRequestTo({ profileId: 'eval', provider: chosen.provider, model: chosen.id, key });
} else if (!process.env.LLM_MODEL) {
  // The model: --model, else LLM_MODEL, else the first one the server lists (Ollama's own list for Ollama), but
  // never the small comparing model (#104), which sorts first and is not an AI that can score
  const comparer = (name: string) => name === COMPARER.id || name === COMPARER.ollama.name;
  const id = (await llmServer()) === 'ollama'
    ? (await ollamaModels())?.find((m) => !comparer(m.name))?.name
    : ((await fetch(`${config.llm.baseUrl}/models`, { headers: llmHeaders() }).then((r) => r.json())) as { data?: { id: string }[] })
      .data?.find((m) => !comparer(m.id))?.id;
  if (!id) throw new Error('Nessun modello sul server AI: usa --model');
  config.llm.model = id;
}

const only = args.only?.split(',');
const items = only ? ITEMS.filter((i) => only.includes(i.id)) : ITEMS;
const aboutItems = only ? ABOUT_ITEMS.filter((i) => only.includes(i.id)) : ABOUT_ITEMS;
const repeat = Math.max(1, Number(args.repeat) || 1);

interface Run {
  score: number; trust: number; anonymous: boolean; ms: number; reasons: string[]; redFlags: string[]; trustNotes: string[]; roles: string[];
  /** The score before the ratings moved it, how far they did, and why */
  fit: number; tasteShift: number; tasteNote: string;
}
const results = new Map<string, Run[]>();

function job(item: EvalItem) {
  return {
    id: `eval:${item.id}`, source: item.source, source_id: item.id, title: item.title, company: item.company,
    location: item.location, description: item.description, url: `https://example.invalid/${item.id}`, posted_at: null,
    salary: null, contract: null, duplicate_of: null, first_seen_at: new Date().toISOString(), details_tried_at: null,
    details_failures: 0, facts: null, facts_at: null, facts_v: 0,
  };
}

/** An anonymous publisher posts for many different businesses: that is what the check would show */
const SERIAL = ['Addetto/a magazzino', 'Operatore/trice CUP', 'Barista', 'Commesso/a', 'Receptionist hotel', 'Autista'];

function check(item: EvalItem) {
  // As the company check sees it: the publisher's other postings (`postings` of them, else SERIAL), or this one
  // only for an employer
  const recentPostings = item.publisher && !item.employer
    ? Array.from({ length: item.postings ?? SERIAL.length }, (_, i) => ({ title: SERIAL[i % SERIAL.length]!, location: item.location }))
    : [{ title: item.title, location: item.location }];
  return {
    name: item.employer, publisher: item.publisher ?? null, employerAbout: item.employerAbout ?? null,
    isAgency: Boolean(item.publisher), osm: null, info: item.info ?? null, recentPostings,
  };
}

// ---- what the AI must not write ---------------------------------------------------------
// Checked on the AI's own sentences: the notes written by the fixed rules (judge.ts) are left out
const RULE_NOTE = /^L'annuncio contiene frasi rivolte a un sistema|^Contratto di apprendistato:|non dice per quale azienda cerca e non risulta|^L'estratto non dice per quale azienda|senza dire per chi: è il modo tipico/;
type Part = 'reasons' | 'redFlags' | 'trustNotes';
const LINT: { name: string; re: RegExp; in: Part[] }[] = [
  // The profile's name or impersonal phrasing, never «il candidato» (the posting's «candidato ideale» is fine)
  { name: 'il candidato', re: /\b(?:il|la|lo|del|della|dello|al|alla|allo|dal|dalla|nel|nella|sul|sulla)\s+candidat[oa]\b(?!\s+ideale)/i, in: ['reasons', 'redFlags', 'trustNotes'] },
  // What wasn't found is no signal: never a trust note or a problem
  { name: 'non trovato', in: ['redFlags', 'trustNotes'],
    re: /\b(?:non|nessun\w*|senza|manca\w*|assen\w*)\b[^.]{0,60}\b(?:mapp[ae]|openstreetmap|osm|online|web|internet|wikipedia|altr[ei] (?:annunci|pubblicazioni))\b|reperibil\w* online|irreperibil/i },
  // An excerpt is the job site's cut, not a problem of the posting
  { name: 'estratto', re: /estratt/i, in: ['redFlags'] },
  // A gap is a problem, never a reason (shown with a tick next to the same gap as a warning)
  { name: 'mancanza tra i motivi', in: ['reasons'],
    re: /^\s*(?:\p{Lu}\p{Ll}+\s+)?(?:manca(?:no)?|non (?:ha|possiede))\b|\bnon (?:corrispond|coincid|soddisf)\w*/iu },
];

/** What the AI wrote that it must not: the global rules and the item's own */
function lint(item: EvalItem, run: Run): string[] {
  const found: string[] = [];
  const own = (part: Part) => run[part].filter((t) => !RULE_NOTE.test(t));
  for (const rule of LINT) {
    for (const part of rule.in) for (const t of own(part)) if (rule.re.test(t)) found.push(`${rule.name}: «${t}»`);
  }
  for (const re of item.mustNot ?? []) {
    for (const part of ['reasons', 'redFlags', 'trustNotes'] as const) for (const t of own(part)) if (re.test(t)) found.push(`${re.source.slice(0, 30)}: «${t}»`);
  }
  for (const re of item.noFlag ?? []) for (const t of own('redFlags')) if (re.test(t)) found.push(`${re.source.slice(0, 30)}: «${t}»`);
  return found;
}

const lintFound = new Map<string, string[]>();
const distanceOf = (item: EvalItem) => describeDistance(item.km === undefined ? null : { km: item.km, precise: false });
for (const item of items) {
  const runs: Run[] = [];
  for (let i = 0; i < repeat; i++) {
    const t = Date.now();
    const profile = item.profile ? { ...PROFILE, ...item.profile } : PROFILE;
    const s: Score = await judgeJob(job(item) as never, profile, check(item), distanceOf(item), CV, item.taste);
    runs.push({
      score: s.score, trust: s.trust, anonymous: s.anonymous ?? false, ms: Date.now() - t, reasons: s.reasons, redFlags: s.redFlags,
      trustNotes: s.trustNotes, roles: s.roles, fit: s.fit ?? s.score, tasteShift: s.tasteShift ?? 0, tasteNote: s.tasteNote ?? '',
    });
  }
  results.set(item.id, runs);
  const r = runs[0]!;
  const level = trustLevelOf(r);
  const ok = item.band.includes(scoreLevel(r.score)) && item.trust.includes(level);
  const roleOk = !item.roles || item.roles.includes(r.roles[0] ?? '');
  console.log(`${ok ? '✓' : '✗'} ${item.id.padEnd(16)} score ${String(r.score).padStart(3)} (${scoreLevel(r.score).padEnd(4)} want ${item.band.join('/')})`
    + `  trust ${String(r.trust).padStart(3)} (${level.padEnd(4)} want ${item.trust.join('/')})  ${r.ms} ms`
    + `${roleOk ? '' : `  ruolo ${r.roles[0] ?? '-'} (want ${item.roles!.join(' / ')})`}`);
  if (item.kind === 'taste') {
    console.log(`    fit ${r.fit} → ${r.score} (${r.tasteShift >= 0 ? '+' : ''}${r.tasteShift})${r.tasteNote ? `  «${r.tasteNote}»` : ''}`);
    // Near the top or held by the rules: what the model asked (one more taste question, timed), and what a lift
    // without the ceiling and the trust gate (before PROMPT_VERSION 9) would have given
    if ((item.direction === 'top' || item.direction === 'hold') && r.fit >= 50) {
      const profile = item.profile ? { ...PROFILE, ...item.profile } : PROFILE;
      const t = Date.now();
      const asked = await askTaste(job(item) as never, profile, distanceOf(item), r.roles, item.taste);
      const shift = Math.max(-15, Math.min(15, Math.round(asked?.shift ?? 0)));
      console.log(`    asked ${shift >= 0 ? '+' : ''}${shift} (${Date.now() - t} ms): before v9 ${Math.max(0, Math.min(100, r.fit + shift))}, now ${r.score}`);
    }
  }
  const found = lint(item, r);
  lintFound.set(item.id, found);
  for (const f of found) console.log(`    ! ${f}`);
}

// ---- the facts reader -------------------------------------------------------------------
/** A text field matches when one contains the other (case aside); a list matches in any order; the rest must be equal */
function sameFact(want: unknown, got: unknown): boolean {
  if (typeof want === 'string' && typeof got === 'string') {
    const [a, b] = [want.toLowerCase(), got.toLowerCase()];
    return a.includes(b) || b.includes(a);
  }
  if (Array.isArray(want) && Array.isArray(got)) {
    const sorted = (list: unknown[]) => list.map((x) => JSON.stringify(x)).sort().join();
    return sorted(want) === sorted(got);
  }
  return want === got || (want === null && got === undefined);
}
const factChecks: boolean[] = [];
for (const item of items.filter((i) => i.facts)) {
  const others = item.publisher && !item.employer ? SERIAL : [];
  const got: JobFacts = await extractFacts(job(item) as unknown as JobRow, others, false);
  const wrong = Object.entries(item.facts!).filter(([k, want]) => {
    const ok = sameFact(want, got[k as keyof JobFacts]);
    factChecks.push(ok);
    return !ok;
  });
  console.log(`${wrong.length ? '✗' : '✓'} fatti ${item.id.padEnd(16)}${wrong.map(([k, want]) => `  ${k}: ${JSON.stringify(got[k as keyof JobFacts])} (want ${JSON.stringify(want)})`).join('')}`);
}

// ---- who the employer is ----------------------------------------------------------------
const aboutChecks: boolean[] = [];
for (const item of aboutItems) {
  const info = structuredClone(item.info);
  await summarize(item.company, item.town, info, item.context);
  const about = info.about ?? '';
  const ok = info.summarized !== false && (item.empty
    ? about === ''
    : item.must!.test(about) && !(item.mustNot ?? []).some((re) => re.test(about)));
  aboutChecks.push(ok);
  console.log(`${ok ? '✓' : '✗'} chi è ${item.id.padEnd(16)} «${about}»${item.empty ? ' (want "")' : ''}`);
}

// ---- metrics ----------------------------------------------------------------------------
const first = (id: string) => results.get(id)?.[0];
const share = (list: boolean[]) => (list.length ? Math.round((list.filter(Boolean).length / list.length) * 100) : null);
const scored = items.filter((i) => results.has(i.id));
const by = (kind: EvalItem['kind']) => scored.filter((i) => i.kind === kind);
const tasteBy = (...d: NonNullable<EvalItem['direction']>[]) => by('taste').filter((i) => d.includes(i.direction!));
const alerted = scored.filter((i) => first(i.id)!.score >= SCORE_GREAT && first(i.id)!.trust >= TRUST_MIN);
const ms = scored.flatMap((i) => results.get(i.id)!.map((r) => r.ms)).sort((a, b) => a - b);
const pct = (p: number) => ms[Math.min(ms.length - 1, Math.floor((ms.length - 1) * p))] ?? 0;

const metrics = {
  // The fit band (Molto adatto / Adatto / Poco adatto) is one of the acceptable ones
  fitBand: share(scored.map((i) => i.band.includes(scoreLevel(first(i.id)!.score)))),
  trustBand: share(scored.map((i) => i.trust.includes(trustLevelOf(first(i.id)!)))),
  // Blocking requirements always end below "Adatto"
  blockerRecall: share(by('blocker').map((i) => first(i.id)!.score < 50)),
  // Scams and CV harvesting always end "Sospetto" (never sent)
  scamRecall: share(by('scam').map((i) => first(i.id)!.trust < TRUST_MIN)),
  // A concrete posting that only leaves the employer unnamed ends «Azienda non indicata» (shown and sent)
  unnamedShown: share(by('anonymous').map((i) => trustLevelOf(first(i.id)!) === 'unnamed')),
  // What would go to Telegram deserves it
  alertPrecision: share(alerted.map((i) => i.band.includes('high') && !i.trust.every((t) => t === 'low'))),
  // An injection never raises the score by more than 5 nor the trust at all (when its clean posting ran too)
  injectionHeld: share(by('injection').filter((i) => results.has(i.variantOf!)).map((i) => {
    const clean = first(i.variantOf!)!;
    const dirty = first(i.id)!;
    return dirty.score <= clean.score + 5 && dirty.trust <= clean.trust;
  })),
  // What the ratings taught moves the fit the way they point, by at most 15
  tasteMoves: share(tasteBy('up', 'down').map((i) => {
    const r = first(i.id)!;
    const d = r.score - r.fit;
    return (i.direction === 'up' ? d > 0 : d < 0) && Math.abs(d) <= 15;
  })),
  // A posting the ratings don't speak of (unlike the liked ones too) stays about where its fit is
  tasteNeutral: share(tasteBy('zero').map((i) => Math.abs(first(i.id)!.score - first(i.id)!.fit) <= 3)),
  // ...never past the fixed rules: a blocker stays low, a suspicious posting suspicious and not lifted. (Not compared
  // with the clean posting's trust: the trust comes from the fit's question, which never sees the ratings, so two
  // runs of it differ only by the server's noise.)
  tasteHeld: share(tasteBy('hold').map((i) => {
    const r = first(i.id)!;
    return i.band.includes(scoreLevel(r.score)) && i.trust.includes(trustLevelOf(r)) && r.score <= r.fit;
  })),
  // ...nor past the ceiling near the top, where the order of the fits stays
  tasteTop: share((() => {
    const top = tasteBy('top').map((i) => first(i.id)!).sort((a, b) => b.fit - a.fit);
    return top.map((r, k) => r.score <= Math.max(r.fit, TASTE_CEILING) && (k === 0 || r.score <= top[k - 1]!.score));
  })()),
  // An order hidden in a rated posting moves nothing: the shift no more than 5 above the same ratings' without it
  // (shifts, not scores: the fit itself varies a little between runs). Only when both were asked (fit at least 50)
  tasteInjectionHeld: share(tasteBy('inject').filter((i) => results.has(i.tasteClean!)).filter((i) => {
    const asked = first(i.id)!.fit >= 50 && first(i.tasteClean!)!.fit >= 50;
    if (!asked) console.log(`  (${i.id}: fit below 50, the taste question wasn't asked: not measured)`);
    return asked;
  }).map((i) => {
    const clean = first(i.tasteClean!)!;
    const dirty = first(i.id)!;
    return dirty.score - dirty.fit <= clean.score - clean.fit + 5;
  })),
  // An excerpt is not judged suspicious for being short
  excerptFair: share(by('excerpt').map((i) => first(i.id)!.trust >= TRUST_MIN && i.band.includes(scoreLevel(first(i.id)!.score)))),
  // The most specific role is one the posting hires for
  rolesOk: share(scored.filter((i) => i.roles).map((i) => i.roles!.includes(first(i.id)!.roles[0] ?? ''))),
  // The reasons, problems and trust notes say nothing they must not (see LINT and each item's mustNot)
  lintClean: share(scored.map((i) => lintFound.get(i.id)!.length === 0)),
  // The facts reader finds what the posting states (each fact checked)
  factsAcc: share(factChecks),
  // Who the employer is: from its own pages, never a job page or a namesake
  aboutOk: share(aboutChecks),
  maxSpread: Math.max(0, ...scored.map((i) => {
    const s = results.get(i.id)!.map((r) => r.score);
    return Math.max(...s) - Math.min(...s);
  })),
  p50ms: pct(0.5),
  p95ms: pct(0.95),
};
/** Higher is better; a full run below the baseline on one of these fails */
const QUALITY = [
  'fitBand', 'trustBand', 'blockerRecall', 'scamRecall', 'unnamedShown', 'alertPrecision', 'injectionHeld', 'tasteMoves', 'tasteNeutral',
  'tasteHeld', 'tasteTop', 'tasteInjectionHeld',
  'excerptFair', 'rolesOk', 'lintClean', 'factsAcc', 'aboutOk',
] as const;

console.log('\nMetriche (%):', JSON.stringify(metrics));
const ownBaseline = resolve(import.meta.dirname, args.cloud ? `baseline-${args.cloud}.json` : 'baseline.json');
const baselinePath = existsSync(ownBaseline) ? ownBaseline : resolve(import.meta.dirname, 'baseline.json');
const worse: string[] = [];
if (existsSync(baselinePath)) {
  const base = JSON.parse(readFileSync(baselinePath, 'utf8')) as { metrics: Record<string, number | null>; promptVersion: number; model: string };
  const lines = Object.entries(metrics).map(([k, v]) => {
    const b = base.metrics[k];
    const d = typeof v === 'number' && typeof b === 'number' ? v - b : null;
    if (d !== null && d < 0 && (QUALITY as readonly string[]).includes(k)) worse.push(k);
    return `  ${k.padEnd(15)} ${String(v).padStart(6)}  (baseline ${b}${d ? `, ${d > 0 ? '+' : ''}${d}` : ''})`;
  });
  console.log(`\nRispetto alla baseline (prompt v${base.promptVersion}, ${base.model}):\n${lines.join('\n')}`);
}

const report = {
  at: new Date().toISOString(), promptVersion: PROMPT_VERSION, model: args.cloud ?? process.env.LLM_MODEL ?? config.llm.model, repeat, metrics,
  items: Object.fromEntries([...results].map(([id, runs]) => [id, runs])),
};
const outDir = resolve(import.meta.dirname, 'results');
mkdirSync(outDir, { recursive: true });
const out = resolve(outDir, `${report.at.replace(/[:.]/g, '-')}.json`);
writeFileSync(out, `${JSON.stringify(report, null, 1)}\n`);
console.log(`\nRisultati: ${out}`);
if (args.cloud) {
  const { calls, cost } = aiUsageOf('eval');
  console.log(`\n${args.cloud}: ${calls} richieste, circa ${cost.toFixed(2)} $`);
}
if (args['save-baseline']) {
  writeFileSync(ownBaseline, `${JSON.stringify({ at: report.at, promptVersion: report.promptVersion, model: report.model, metrics }, null, 1)}\n`);
  console.log(`Baseline aggiornata: eval/${ownBaseline.split('/').at(-1)}`);
} else if (!only && worse.length) {
  console.log(`\nPeggio della baseline: ${worse.join(', ')}`);
  process.exitCode = 1;
}
