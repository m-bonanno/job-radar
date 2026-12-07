import { contractLines } from '../../../shared/pay.ts';
import { whatToBring } from '../../../shared/interview.ts';
import { employerOf, mapsDirectionsUrl } from '../../../shared/rules.ts';
import type { InterviewPrep, JobFacts, Match } from '../../../shared/types.ts';
import type { JobRow } from './db.ts';
import { esc } from './messages.ts';
import { cvText } from './profiles.ts';
import { askJson } from './scorer.ts';
import type { Profile } from './types.ts';

// «Preparati al colloquio» (#268): the questions an interviewer will likely ask and how to answer them from the CV,
// written by the profile's AI (the CV goes only there, as for the cover letter), and the whole page as a Telegram
// message for the person's own chat.

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

function system(firstName: string): string {
  return `You help one candidate prepare a job interview in Italy, from their CV and the job posting. Write in Italian.
- "questions": 5 to 8 questions the interviewer will likely ask for THIS role and posting (the usual ones for the
  role, and the posting's own duties and requirements), each with "hint": one or two short sentences on how
  ${firstName} can answer, using ONLY facts in the CV (experience, tasks, places, courses). When the CV has nothing
  that fits, say what to answer honestly (willingness to learn, a similar task) without inventing anything.
- "toAsk": 2 or 3 questions worth asking the interviewer, about what the posting leaves open (hours and days, the
  contract and its length, the start date, the trial period, who they would work with).
Rules: never invent experience, titles, certificates, numbers, dates or languages; second person singular ("tu"),
gender-neutral; plain words, no jargon, no emoji, no placeholders in square brackets. Reply with JSON only.`;
}

const SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array', minItems: 3, maxItems: 8,
      items: {
        type: 'object',
        properties: { question: { type: 'string', maxLength: 200 }, hint: { type: 'string', maxLength: 400 } },
        required: ['question', 'hint'],
      },
    },
    toAsk: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'string', maxLength: 200 } },
  },
  required: ['questions', 'toAsk'],
};

/** The questions for one job, from the CV and the posting (can take a minute on the local AI) */
export async function writeInterviewPrep(job: JobRow, profile: Profile): Promise<InterviewPrep> {
  const facts = job.facts ? (JSON.parse(job.facts) as JobFacts) : null;
  const { employer } = employerOf({ company: job.company, facts, title: job.title });
  const user = `CANDIDATE: ${profile.name}
Languages: ${profile.languages || 'see CV'}

CV:
${clip(await cvText(profile), 6000)}

JOB POSTING
Title: ${job.title}
Employer: ${employer ?? 'not named'}
Location: ${job.location ?? 'n/a'}
Description:
${clip(job.description ?? '(no description: use the title only, keep it general)', 5000)}`;
  const firstName = profile.name.trim().split(/\s+/)[0] || 'la persona';
  const out = await askJson<{ questions?: unknown; toAsk?: unknown }>(system(firstName), user, 'interview_prep', SCHEMA, 1600, 0.4);
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const questions = (Array.isArray(out.questions) ? out.questions : [])
    .map((q: { question?: unknown; hint?: unknown }) => ({ question: text(q?.question, 200), hint: text(q?.hint, 400) }))
    .filter((q) => q.question)
    .slice(0, 8);
  const toAsk = (Array.isArray(out.toAsk) ? out.toAsk : []).map((q) => text(q, 200)).filter(Boolean).slice(0, 3);
  if (!questions.length) throw new Error("l'AI non ha scritto le domande: riprova");
  return { questions, toAsk, updatedAt: new Date().toISOString() };
}

/** Telegram's limit for one message is 4096 characters: the end is cut, never the head */
const TELEGRAM_MAX = 4000;

/**
 * The page as one Telegram message: the job, when (if the person wrote it), how to get there (a link to the map
 * from home), what to bring, what the contract must give and the questions (when written)
 */
export function interviewMessage(m: Match, profile: Profile, when?: string): string {
  const out: string[] = [`🗓 <b>Preparati al colloquio</b>`, `<b>${esc(m.title)}</b>${m.company ? ` · ${esc(m.company)}` : ''}`];
  if (when) out.push(`Quando: ${esc(when)}`);
  const place = m.workAddress ?? m.location;
  if (place) {
    const home = profile.home?.address;
    out.push(`Dove: ${esc(place)}${home ? ` · <a href="${esc(mapsDirectionsUrl(home, place))}">come arrivare</a>` : ''}`);
  }
  const list = (title: string, lines: string[]) => (lines.length ? [``, `<b>${title}</b>`, ...lines.map((l) => `• ${esc(l)}`)] : []);
  out.push(...list('Cosa portare', whatToBring(m.asked, profile.has)));
  // The contract before the questions: a message too long loses the end of the questions, never the contract
  out.push(...list('Cosa deve darti il contratto', contractLines(m)));
  if (m.interview) {
    out.push(``, `<b>Cosa ti chiederanno, probabilmente</b>`);
    m.interview.questions.forEach((q, i) => out.push(`${i + 1}. ${esc(q.question)}`, `   <i>${esc(q.hint)}</i>`));
    out.push(...list('Cosa chiedere tu', m.interview.toAsk));
  }
  const html = out.join('\n');
  if (html.length <= TELEGRAM_MAX) return html;
  // Cut at a line, so no tag is left open
  return `${html.slice(0, html.lastIndexOf('\n', TELEGRAM_MAX - 20))}\n…`;
}
