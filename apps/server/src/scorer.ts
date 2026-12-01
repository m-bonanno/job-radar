import { JOB_ROLES } from '../../../shared/rules.ts';
import { config } from './config.ts';
import type { JobRow } from './db.ts';
import { currentModel } from './models.ts';
import { cvText } from './profiles.ts';
import type { Profile, Score } from './types.ts';
import type { TravelMode } from '../../../shared/types.ts';

// Talks to llama.cpp's llama-server through its OpenAI-compatible API.

export async function llmHealthy(): Promise<boolean> {
  try {
    const res = await fetch(`${config.llm.baseUrl.replace(/\/v1$/, '')}/health`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return false;
    // Router mode (models with a load status): the chosen model must be in the folder
    const list = await fetch(`${config.llm.baseUrl}/models`, { signal: AbortSignal.timeout(3000) })
      .then((r) => (r.ok ? (r.json() as Promise<{ data?: { id: string; status?: unknown }[] }>) : undefined))
      .catch(() => undefined);
    const models = list?.data ?? [];
    if (models.some((m) => m.status !== undefined)) return models.some((m) => m.id === currentModel());
    return true;
  } catch {
    return false;
  }
}

const TRAVEL_EN: Record<TravelMode, string> = { car: 'own car or motorbike', bus: 'bus', train: 'train', bike: 'bike or on foot' };

/** How the candidate gets to work, for judging reachability (a job needing a car is blocking without one) */
function travelLine(profile: Profile): string {
  const t = profile.travel;
  if (!t) return 'Gets to work by: not stated';
  if (t.remoteOnly) return 'Wants remote work only: a job on site is a blocking problem';
  const modes = t.modes.map((m) => TRAVEL_EN[m]).join(', ') || 'not stated';
  const noCar = !t.modes.includes('car') ? '; has NO car: a job that requires one ("automunita", own car, places without buses) is a blocking problem' : '';
  return `Gets to work by: ${modes}${noCar}`;
}

/** Worth retrying in a few minutes: network error, timeout, 5xx (e.g. 503 while the model reloads), bad output */
export class LlmTransientError extends Error {}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

export async function scoreJob(job: JobRow, profile: Profile, companyCheck: string, distance: string): Promise<Score> {
  const trackIds = [...profile.tracks.map((t) => t.id), 'other'];
  const tracks = profile.tracks
    .map((t) => `- ${t.id}: ${t.label} (priority ${t.priority}${t.priority === 1 ? ', preferred' : ''})`)
    .join('\n');

  const firstName = profile.name.trim().split(/\s+/)[0] || 'the candidate';
  const system = `You are a careful recruiter in Italy. You rate how well one job posting fits one candidate.
Score from 0 to 100:
- 85-100: the candidate's experience covers the core duties, location and schedule fit, nothing blocking.
- 65-84: good fit with minor gaps.
- 40-64: partial fit (some relevant experience, or notable gaps).
- 0-39: poor fit, or a blocking requirement (required degree/licence/skill the candidate lacks, fluent English required, wrong area, excluded job type).
Prefer the candidate's priority-1 track: an equally good fit in a lower-priority track scores about 5-10 points less.
Be strict about hard requirements stated in the posting. Do not invent facts that are not in the posting.
Hard rules (score 20 or less):
- "Mobilità volontaria", "mobilità esterna" and similar public-sector transfers are only open to people already employed by a public administration. Public competitions ("concorso pubblico", "bando") that require a degree the candidate doesn't have also fail.
- Postings reserved to "categorie protette" (L. 68/99) or to people registered in special lists, unless the candidate profile says they qualify.
- A required degree, professional register, licence or specific certification the CV doesn't show.
- A senior, managerial or specialist role (engineer, HR manager, accountant with a degree, developer) far above the candidate's experience.
Use the whole scale: most postings are NOT a 90. Reserve 90+ for postings that match the candidate's past roles almost exactly.

Separately, rate "trust" from 0 to 100: how genuine and concrete the posting itself looks, regardless of the fit.
- 80-100: identifiable employer (or a known staffing agency with a named client/sector), concrete duties, clear place, contract or hours.
- 50-79: real but thin posting (few details, generic text).
- 20-49: suspicious: no identifiable employer or office, vague or copy-paste duties, one "consulting" company posting many unrelated roles at once (typical CV harvesting or sales lead generation), pay or growth promises too good, "no experience needed" for everything.
- 0-19: likely scam or disguised commission-only sales / pyramid scheme.
Use the COMPANY CHECK section as evidence. A company found on the map, its own website or a Wikipedia page matching it
are good signs; a company NOT found on the map or online means nothing (most small businesses are missing): never
mention that in "trustNotes" or "redFlags".
Put the evidence behind the trust rating in "trustNotes" (Italian, max 3 short sentences).

Separately, list in "roles" the 1 to 3 roles the posting actually hires for, chosen from the allowed list, most specific first.
Judge them from the duties described in the posting, not from the candidate's wishes and not from the search that found it. Examples:
"Segretario/a" answers phones and keeps the agenda; "Addetto/a back office" handles orders, documents and data behind the scenes;
"Impiegato/a amministrativo/a" does invoices and admin paperwork; "Commesso/a" / "Addetto/a vendite" serve customers in a shop;
any manager, head or coordinator role (HR manager, store manager) is "Responsabile / manager"; engineers, developers,
nurses and other qualified specialists are "Tecnica / specialista". Use "Altro" only when no listed role fits, and never together with another role.

Write "reasons", "redFlags" and "trustNotes" in Italian, each item one short sentence (max ~25 words), never repeating a sentence.
Refer to the candidate as "${firstName}" or impersonally, never as "la candidata" or "il candidato".
Example reasons: "${firstName} ha già fatto accoglienza e agenda in uno studio", "Manca la patente C richiesta". Reply with JSON only.`;

  const user = `CANDIDATE: ${profile.name}
Area: ${profile.location.label}${profile.location.allowRemote ? ' (remote also OK)' : ''}
Reachable places: ${profile.location.allowedPlaces.join(', ')}
NOT reachable (a job based there is a blocking problem): ${(profile.location.blockedPlaces ?? []).join(', ') || 'none'}
Hours: ${profile.hours.join(', ')}${profile.shiftsOk ? '; shifts and weekends OK' : ''}
${travelLine(profile)}
Languages: ${profile.languages}
Tracks:
${tracks}
Notes: ${profile.notes}

CV:
${clip(await cvText(profile), 6000)}

JOB POSTING
Title: ${job.title}
Company: ${job.company ?? 'n/a'}
Location: ${job.location ?? 'n/a'}
${distance}
Contract: ${job.contract ?? 'n/a'}
Salary: ${job.salary ?? 'n/a'}
Description:
${clip(job.description ?? '(no description, judge from the title only and be cautious)', 5000)}

COMPANY CHECK
${companyCheck}`;

  const body = JSON.stringify({
    model: currentModel(),
    temperature: 0.1,
    repeat_penalty: 1.15,
    max_tokens: 1600,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    // Qwen-style models: answer directly, no hidden reasoning pass
    chat_template_kwargs: { enable_thinking: false },
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'job_score',
        schema: {
          type: 'object',
          properties: {
            // First, so the roles are read off the posting before judging the fit for the candidate
            roles: { type: 'array', items: { type: 'string', enum: JOB_ROLES }, minItems: 1, maxItems: 3 },
            score: { type: 'integer', minimum: 0, maximum: 100 },
            track: { type: 'string', enum: trackIds },
            reasons: { type: 'array', items: { type: 'string', maxLength: 220 }, maxItems: 3 },
            redFlags: { type: 'array', items: { type: 'string', maxLength: 220 }, maxItems: 3 },
            trust: { type: 'integer', minimum: 0, maximum: 100 },
            trustNotes: { type: 'array', items: { type: 'string', maxLength: 220 }, maxItems: 3 },
          },
          required: ['roles', 'score', 'track', 'reasons', 'redFlags', 'trust', 'trustNotes'],
        },
      },
    },
  });

  // A cut-off or malformed answer is retried once right away; a second one counts as a failed attempt
  let parsed: Partial<Score>;
  try {
    parsed = await complete(body);
  } catch (err) {
    if (!(err instanceof BadAnswer)) throw err;
    parsed = await complete(body);
  }
  return {
    score: Math.max(0, Math.min(100, Math.round(Number(parsed.score) || 0))),
    track: trackIds.includes(parsed.track ?? '') ? parsed.track! : 'other',
    reasons: (parsed.reasons ?? []).slice(0, 3),
    redFlags: (parsed.redFlags ?? []).slice(0, 3),
    trust: Math.max(0, Math.min(100, Math.round(Number(parsed.trust) || 0))),
    trustNotes: (parsed.trustNotes ?? []).slice(0, 3),
    // The grammar only allows listed roles; checked again in case the server ignored it
    roles: pickRoles(parsed.roles),
  };
}

/** Listed roles only, no repeats, at most 3; "Altro" only when it is the only one */
function pickRoles(roles: unknown): string[] {
  const listed = [...new Set(Array.isArray(roles) ? roles : [])]
    .filter((r): r is string => (JOB_ROLES as readonly unknown[]).includes(r));
  const specific = listed.filter((r) => r !== 'Altro');
  return (specific.length ? specific : listed).slice(0, 3);
}

class BadAnswer extends LlmTransientError {}

async function complete<T = Partial<Score>>(body: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${config.llm.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(180_000),
      body,
    });
  } catch (err) {
    // Connection refused, reset, timeout
    throw new LlmTransientError(`LLM non raggiungibile: ${err instanceof Error ? err.message : err}`);
  }
  if (res.status >= 500) throw new LlmTransientError(`LLM HTTP ${res.status}: ${clip(await res.text(), 200)}`);
  if (!res.ok) {
    const text = clip(await res.text(), 200);
    // Router mode: the chosen model isn't there (yet): wait for it instead of failing the job
    if (res.status === 400 && /model .* not found/i.test(text)) throw new LlmTransientError(`modello AI non disponibile: ${text}`);
    throw new Error(`LLM HTTP ${res.status}: ${text}`);
  }

  const data = (await res.json().catch(() => undefined)) as
    | { choices?: { finish_reason?: string; message?: { content?: string } }[] }
    | undefined;
  const choice = data?.choices?.[0];
  if (choice?.finish_reason === 'length') throw new BadAnswer("risposta dell'LLM troncata");
  try {
    const parsed = JSON.parse(choice?.message?.content ?? '') as unknown;
    if (typeof parsed !== 'object' || parsed === null) throw new Error('not an object');
    return parsed as T;
  } catch {
    throw new BadAnswer("risposta dell'LLM non valida (JSON)");
  }
}

/**
 * One small JSON answer from the local LLM, shaped by a JSON schema (the grammar keeps it to
 * the schema: enums can only pick listed values). Retried once on a cut-off or malformed answer.
 */
export async function askJson<T>(system: string, user: string, name: string, schema: object, maxTokens = 300, temperature = 0): Promise<T> {
  const body = JSON.stringify({
    model: currentModel(),
    temperature,
    max_tokens: maxTokens,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    chat_template_kwargs: { enable_thinking: false },
    response_format: { type: 'json_schema', json_schema: { name, schema } },
  });
  try {
    return await complete<T>(body);
  } catch (err) {
    if (!(err instanceof BadAnswer)) throw err;
    return complete<T>(body);
  }
}
