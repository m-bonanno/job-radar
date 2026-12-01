import { employerOf } from '../../../shared/rules.ts';
import type { CoverLetter, JobFacts } from '../../../shared/types.ts';
import type { JobRow } from './db.ts';
import { cvText } from './profiles.ts';
import { askJson } from './scorer.ts';
import type { Profile } from './types.ts';

// Cover letters written by the local LLM from the CV and the posting. The CV never leaves this
// machine. Facts come from the CV only: the model is told not to invent experience or titles.

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

const SYSTEM = `You write job applications in Italian for one candidate, from their CV and one job posting.
Write:
- "subject": an email subject like "Candidatura per <ruolo> – <Nome Cognome>".
- "email": a cover letter email of 140-220 words. Open with "Gentile Responsabile della selezione," unless the
  posting names the person to write to. Say which position, why this candidate fits it, linking 2-3 concrete
  experiences or skills FROM THE CV to the duties in the posting, and availability for an interview. Close with
  "Cordiali saluti," and the candidate's full name as written in the CV, then a line with phone and email only if
  the CV gives them.
- "message": a short version of 50-90 words for a LinkedIn or WhatsApp message or a contact form: greeting, the
  position, the two strongest reasons, a thank you and the name.
Rules: use ONLY facts in the CV and the posting; never invent experience, titles, certificates, numbers, dates or
languages. Plain, warm and professional Italian, first person, no clichés like "sono una persona dinamica e
solare", no emoji, no placeholders in square brackets. Reply with JSON only.`;

const SCHEMA = {
  type: 'object',
  properties: {
    subject: { type: 'string', maxLength: 140 },
    email: { type: 'string', maxLength: 2600 },
    message: { type: 'string', maxLength: 900 },
  },
  required: ['subject', 'email', 'message'],
};

/** Who hires (named, or as the posting describes it) and who published, for the letter's greeting */
function companyLines(job: JobRow): string {
  const facts = job.facts ? (JSON.parse(job.facts) as JobFacts) : null;
  const { employer, publisher, employerAbout } = employerOf({ company: job.company, facts });
  const lines = [`Employer: ${employer ?? `not named${employerAbout ? ` (${employerAbout})` : ''}`}`];
  if (publisher) lines.push(`Published by: ${publisher} (recruiter or job site; write to the employer, through them)`);
  return lines.join('\n');
}

export async function writeLetter(job: JobRow, profile: Profile): Promise<CoverLetter> {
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
  const out = await askJson<Partial<CoverLetter>>(SYSTEM, user, 'cover_letter', SCHEMA, 1400, 0.6);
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
