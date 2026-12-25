import { keepIds } from '../../../shared/career.ts';
import { CV_LIMITS, cleanCv, cvInOrder, emptyCv } from '../../../shared/cv.ts';
import type { CvDoc, CvForJob } from '../../../shared/types.ts';
import type { JobRow } from './db.ts';
import { PlainError } from './plainError.ts';
import { uploadedCvText } from './profiles.ts';
import { askJson } from './scorer.ts';
import { clip } from './text.ts';
import type { Profile } from './types.ts';

// «Il tuo CV» (#264): the fields filled by the profile's AI from the uploaded CV (the text goes only there, as for
// scoring), and «CV per questo annuncio», where the AI only picks an order (shared/cv.ts applies it).


const FILL_SYSTEM = `You copy a CV into fields, in the language it is written in (usually Italian). Copy, never invent:
every value must come from the CV text; leave a field empty ("") or a list empty when the CV doesn't say it.
- "headline": the work the person does or looks for, as the CV says it (e.g. "Impiegato/a amministrativo/a"), else "".
- "summary": the CV's own presentation or profile paragraph, else "". Do not write one.
- "experiences": each job, most recent first: role, employer, place, from, to (as written: "2019", "03/2021",
  "in corso"), and "points": the tasks or results listed for it, one short line each, in the CV's words.
- "education": each school, course or qualification: title, school, place, from, to.
- "languages": each language with its level as written ("madrelingua", "B1", "buono").
- "certificates": driving licences, certificates, courses (HACCP, sicurezza, muletto…), one per line.
- "availability": what the CV says about availability (from when, shifts, travel), else "".
- "email", "phone", "town" (town and province only, never the street).
Reply with JSON only.`;

const line = { type: 'string', maxLength: CV_LIMITS.line };
const FILL_SCHEMA = {
  type: 'object',
  properties: {
    headline: line, email: line, phone: line, town: line, summary: { type: 'string', maxLength: CV_LIMITS.summary },
    experiences: {
      type: 'array', maxItems: CV_LIMITS.experiences,
      items: {
        type: 'object',
        properties: {
          role: line, employer: line, place: line, from: line, to: line,
          points: { type: 'array', maxItems: CV_LIMITS.points, items: { type: 'string', maxLength: CV_LIMITS.point } },
        },
        required: ['role', 'employer', 'place', 'from', 'to', 'points'],
      },
    },
    education: {
      type: 'array', maxItems: CV_LIMITS.education,
      items: {
        type: 'object', properties: { title: line, school: line, place: line, from: line, to: line },
        required: ['title', 'school', 'place', 'from', 'to'],
      },
    },
    languages: {
      type: 'array', maxItems: CV_LIMITS.languages,
      items: { type: 'object', properties: { name: line, level: line }, required: ['name', 'level'] },
    },
    certificates: { type: 'array', maxItems: CV_LIMITS.certificates, items: line },
    availability: line,
  },
  required: ['headline', 'email', 'phone', 'town', 'summary', 'experiences', 'education', 'languages', 'certificates', 'availability'],
};

/**
 * The CV's fields from its text, by the profile's AI («Compila dal CV» and «Riprendi i testi dal CV originale»): not
 * saved, the person reads and corrects them first. The look (template, colour, photo, language) stays as it was
 */
export async function cvDocFromCv(profile: Profile, current: CvDoc | null): Promise<CvDoc> {
  const text = await uploadedCvText(profile);
  if (!text.trim()) throw new PlainError('Il CV caricato non ha testo leggibile: compila i campi a mano.');
  const out = await askJson<Record<string, unknown>>(FILL_SYSTEM, `CV:\n${clip(text, 9000)}`, 'cv_fields', FILL_SCHEMA, 3500, 0);
  const look = current ?? emptyCv();
  const doc = cleanCv({
    ...out, name: current?.name || profile.name, consent: look.consent, template: look.template, accent: look.accent, photo: look.photo, lang: look.lang,
    updatedAt: look.updatedAt,
  });
  // The pay of «La mia carriera» is kept by the job's id
  return { ...doc, experiences: keepIds(doc.experiences, current?.experiences ?? []) };
}

const ORDER_SYSTEM = `You help one candidate send their CV to one job posting. You may ONLY change the ORDER of what the
CV already holds: which experiences come first, and within each experience which points come first, so that what
matters most for THIS posting is read first. You cannot write, rewrite, add or remove anything.
Answer "experiences": the experience ids, most relevant first; "points": for each experience id, the point
numbers (0-based, as listed) most relevant first. Reply with JSON only.`;

const ORDER_SCHEMA = {
  type: 'object',
  properties: {
    experiences: { type: 'array', items: { type: 'string', maxLength: 40 }, maxItems: CV_LIMITS.experiences },
    points: { type: 'object', additionalProperties: { type: 'array', items: { type: 'integer' }, maxItems: CV_LIMITS.points } },
  },
  required: ['experiences', 'points'],
};

/** «CV per questo annuncio»: the saved CV in the order the AI picked for the posting, and what moved */
export async function cvForJob(doc: CvDoc, job: JobRow): Promise<CvForJob> {
  const shown = doc.experiences.filter((e) => !e.hidden);
  const lines = shown.map((e) => [
    `[${e.id}] ${[e.role, e.employer, e.place].filter(Boolean).join(', ')} (${[e.from, e.to].filter(Boolean).join(' – ')})`,
    ...e.points.map((p, i) => `  ${i}. ${p.text}`),
  ].join('\n'));
  const user = `CV EXPERIENCES
${lines.join('\n') || '(none)'}

JOB POSTING
Title: ${job.title}
Description:
${clip(job.description ?? '(no description)', 4000)}`;
  const order = await askJson<{ experiences?: unknown; points?: unknown }>(ORDER_SYSTEM, user, 'cv_order', ORDER_SCHEMA, 600, 0);
  return cvInOrder(doc, order);
}
