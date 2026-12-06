import { employerOf } from '../../../shared/rules.ts';
import type { CoverLetter, JobFacts, LetterStyle } from '../../../shared/types.ts';
import { getCompanyInfo, type JobRow } from './db.ts';
import { cvText } from './profiles.ts';
import { askJson } from './scorer.ts';
import type { Profile } from './types.ts';

// Cover letters written by the local LLM from the CV and the posting. The CV never leaves this
// machine. Facts come from the CV only: the model is told not to invent experience or titles.

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

const WORDS: Record<LetterStyle['length'], { email: string; message: string }> = {
  short: { email: '90-130', message: '40-60' },
  normal: { email: '140-220', message: '50-90' },
  detailed: { email: '230-320', message: '70-110' },
};

const TONE: Record<LetterStyle['tone'], string> = {
  formal: 'Formal, professional Italian. Open with "Gentile Responsabile della selezione," unless the posting names the person '
    + 'to write to; close with "Cordiali saluti,".',
  warm: 'Warm and direct but still professional Italian, as to a small business: open with "Buongiorno," (or the person\'s '
    + 'name if the posting gives it); close with "Un cordiale saluto,". Shorter sentences, no stiff formulas.',
};

/** The instructions for one tone and length */
function system(style: LetterStyle): string {
  const words = WORDS[style.length];
  return `You write job applications in Italian for one candidate, from their CV and one job posting.
Write:
- "subject": an email subject like "Candidatura per <ruolo> – <Nome Cognome>".
- "email": a cover letter email of ${words.email} words, in this order: (1) which position; (2) only when ABOUT THE
  EMPLOYER is given: one sentence on what the employer does, in your words but only from ABOUT THE EMPLOYER, and why
  that interests the candidate; (3) why this candidate fits, linking ${style.length === 'short' ? '1-2' : style.length === 'detailed' ? '3-4' : '2-3'} concrete experiences or skills
  FROM THE CV to the duties in the posting; (4) availability for an interview. After the closing write the candidate's
  full name as written in the CV, then a line with phone and email only if the CV gives them.
- "message": a short version of ${words.message} words for a LinkedIn or WhatsApp message or a contact form: greeting,
  the position, the two strongest reasons, a thank you and the name.
Tone: ${TONE[style.tone]}
ABOUT THE EMPLOYER: use it only if it clearly concerns this employer; never add anything it doesn't say, nor praise
it doesn't support ("leader", "eccellenza", "prestigiosa"). Without it, don't describe the employer.
Rules: use ONLY facts in the CV, the posting and ABOUT THE EMPLOYER; never invent experience, titles, certificates,
numbers, dates or languages. First person, no clichés like "sono una persona dinamica e solare", no emoji, no
placeholders in square brackets. Reply with JSON only.`;
}

export const DEFAULT_LETTER_STYLE: LetterStyle = { tone: 'formal', length: 'normal' };

/** A style sent by the page, or the default for anything not recognised */
export function letterStyle(body: unknown): LetterStyle {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  return {
    tone: b.tone === 'warm' ? 'warm' : 'formal',
    length: b.length === 'short' || b.length === 'detailed' ? b.length : 'normal',
  };
}

const SCHEMA = {
  type: 'object',
  properties: {
    subject: { type: 'string', maxLength: 140 },
    email: { type: 'string', maxLength: 2600 },
    message: { type: 'string', maxLength: 900 },
  },
  required: ['subject', 'email', 'message'],
};

/**
 * Who hires (named, or as the posting describes it), who published, and what is known about the employer (its
 * "chi è": website, Wikipedia, Brave Search), for the letter's greeting and one sentence about the company
 */
function companyLines(job: JobRow): string {
  const facts = job.facts ? (JSON.parse(job.facts) as JobFacts) : null;
  const { employer, publisher, employerAbout } = employerOf({ company: job.company, facts, title: job.title });
  const lines = [`Employer: ${employer ?? `not named${employerAbout ? ` (${employerAbout})` : ''}`}`];
  if (publisher) lines.push(`Published by: ${publisher} (recruiter or job site; write to the employer, through them)`);
  const about = employer && job.company_key ? getCompanyInfo(job.company_key)?.about : undefined;
  if (about) lines.push(`ABOUT THE EMPLOYER (from its website, Wikipedia or a web search; may be incomplete): ${about}`);
  return lines.join('\n');
}

export async function writeLetter(job: JobRow, profile: Profile, style: LetterStyle = DEFAULT_LETTER_STYLE): Promise<CoverLetter> {
  const user = `CANDIDATE: ${profile.name}
Languages: ${profile.languages || 'see CV'}
Notes from the candidate: ${profile.notes || '-'}

CV:
${clip(await cvText(profile), 6000)}

JOB POSTING
Title: ${job.title}
${companyLines(job)}
Location: ${job.location ?? 'n/a'}
Description:
${clip(job.description ?? '(no description: write from the title, keep it general)', 5000)}`;
  // Some variety, so "Rigenera" gives a different version
  const out = await askJson<Partial<CoverLetter>>(system(style), user, 'cover_letter', SCHEMA, style.length === 'detailed' ? 1800 : 1400, 0.6);
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const letter: CoverLetter = {
    subject: text(out.subject, 140),
    email: text(out.email, 2600),
    message: text(out.message, 900),
    updatedAt: new Date().toISOString(),
    edited: false,
  };
  if (!letter.email) throw new Error("l'AI non ha scritto la lettera: riprova");
  return letter;
}

/** A letter edited in the UI: checked and stored as it is */
export function editedLetter(body: unknown): CoverLetter | string {
  if (typeof body !== 'object' || body === null) return 'Dati non validi';
  const b = body as Record<string, unknown>;
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);
  const subject = text(b.subject, 200);
  const email = text(b.email, 6000);
  const message = text(b.message, 2000);
  if (subject === undefined || email === undefined || message === undefined) return 'Lettera non valida';
  return { subject, email, message, updatedAt: new Date().toISOString(), edited: true };
}
