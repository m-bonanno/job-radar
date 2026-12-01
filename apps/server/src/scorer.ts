import { config } from './config.ts';
import type { JobRow } from './db.ts';
import { cvText } from './profiles.ts';
import type { Profile, Score } from './types.ts';

// Talks to llama.cpp's llama-server through its OpenAI-compatible API.

export async function llmHealthy(): Promise<boolean> {
  try {
    const res = await fetch(`${config.llm.baseUrl.replace(/\/v1$/, '')}/health`, {
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

export async function scoreJob(job: JobRow, profile: Profile, companyCheck: string): Promise<Score> {
  const trackIds = [...profile.tracks.map((t) => t.id), 'other'];
  const tracks = profile.tracks
    .map((t) => `- ${t.id}: ${t.label} (priority ${t.priority}${t.priority === 1 ? ', preferred' : ''})`)
    .join('\n');

  const system = `You are a careful recruiter in Italy. You rate how well one job posting fits one candidate.
Score from 0 to 100:
- 85-100: the candidate's experience covers the core duties, location and schedule fit, nothing blocking.
- 65-84: good fit with minor gaps.
- 40-64: partial fit (some relevant experience, or notable gaps).
- 0-39: poor fit, or a blocking requirement (required degree/licence/skill she lacks, fluent English required, wrong area, excluded job type).
Prefer the candidate's priority-1 track: an equally good fit in a lower-priority track scores about 5-10 points less.
Be strict about hard requirements stated in the posting. Do not invent facts that are not in the posting.
Hard rules (score 20 or less):
- "Mobilità volontaria", "mobilità esterna" and similar public-sector transfers are only open to people already employed by a public administration. Public competitions ("concorso pubblico", "bando") that require a degree she doesn't have also fail.
- Postings reserved to "categorie protette" (L. 68/99) or to people registered in special lists, unless the candidate profile says she qualifies.
- A required degree, professional register, licence or specific certification the CV doesn't show.
- A senior, managerial or specialist role (engineer, HR manager, accountant with a degree, developer) far above her experience.
Use the whole scale: most postings are NOT a 90. Reserve 90+ for postings that match her past roles almost exactly.

Separately, rate "trust" from 0 to 100: how genuine and concrete the posting itself looks, regardless of the fit.
- 80-100: identifiable employer (or a known staffing agency with a named client/sector), concrete duties, clear place, contract or hours.
- 50-79: real but thin posting (few details, generic text).
- 20-49: suspicious: no identifiable employer or office, vague or copy-paste duties, one "consulting" company posting many unrelated roles at once (typical CV harvesting or sales lead generation), pay or growth promises too good, "no experience needed" for everything.
- 0-19: likely scam or disguised commission-only sales / pyramid scheme.
Use the COMPANY CHECK section as evidence but don't overweight a missing map entry alone.
Put the evidence behind the trust rating in "trustNotes" (Italian, max 3 short sentences).

Write "reasons", "redFlags" and "trustNotes" in Italian, each item one short sentence (max ~25 words), never repeating a sentence. Reply with JSON only.`;

  const user = `CANDIDATE: ${profile.name}
Area: ${profile.location.label}${profile.location.allowRemote ? ' (remote also OK)' : ''}
Reachable places: ${profile.location.allowedPlaces.join(', ')}
NOT reachable (a job based there is a blocking problem): ${(profile.location.blockedPlaces ?? []).join(', ') || 'none'}
Hours: ${profile.hours.join(', ')}${profile.shiftsOk ? '; shifts and weekends OK' : ''}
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
Contract: ${job.contract ?? 'n/a'}
Salary: ${job.salary ?? 'n/a'}
Description:
${clip(job.description ?? '(no description, judge from the title only and be cautious)', 5000)}

COMPANY CHECK
${companyCheck}`;

  const res = await fetch(`${config.llm.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(180_000),
    body: JSON.stringify({
      model: config.llm.model,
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
              score: { type: 'integer', minimum: 0, maximum: 100 },
              track: { type: 'string', enum: trackIds },
              reasons: { type: 'array', items: { type: 'string', maxLength: 220 }, maxItems: 3 },
              redFlags: { type: 'array', items: { type: 'string', maxLength: 220 }, maxItems: 3 },
              trust: { type: 'integer', minimum: 0, maximum: 100 },
              trustNotes: { type: 'array', items: { type: 'string', maxLength: 220 }, maxItems: 3 },
            },
            required: ['score', 'track', 'reasons', 'redFlags', 'trust', 'trustNotes'],
          },
        },
      },
    }),
  });
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${clip(await res.text(), 200)}`);

  const data = (await res.json()) as { choices: { message: { content: string } }[] };
  const parsed = JSON.parse(data.choices[0]?.message.content ?? '{}') as Partial<Score>;
  return {
    score: Math.max(0, Math.min(100, Math.round(Number(parsed.score) || 0))),
    track: trackIds.includes(parsed.track ?? '') ? parsed.track! : 'other',
    reasons: (parsed.reasons ?? []).slice(0, 3),
    redFlags: (parsed.redFlags ?? []).slice(0, 3),
    trust: Math.max(0, Math.min(100, Math.round(Number(parsed.trust) || 0))),
    trustNotes: (parsed.trustNotes ?? []).slice(0, 3),
  };
}
