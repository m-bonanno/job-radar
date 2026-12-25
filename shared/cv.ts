// «Il tuo CV» (#264): the CV as fields, checked the same way on the server (what is saved, what the AI filled) and in
// the browser (the form), its headings in Italian or English, and «CV per questo annuncio»: the AI only picks an
// order, applied here, so nothing can be added that the fields don't hold.

import type { CvAccent, CvDoc, CvExperience, CvPoint, CvSchool, CvTemplate } from './types.ts';

export const CV_LIMITS = {
  line: 160,
  summary: 800,
  point: 300,
  experiences: 20,
  points: 12,
  education: 10,
  languages: 10,
  certificates: 20,
};

export const CV_TEMPLATES: readonly CvTemplate[] = ['single', 'sidebar'];
export const CV_TEMPLATE_LABEL: Record<CvTemplate, string> = { single: 'Una colonna', sidebar: 'Con colonna laterale' };
/** The accent colours: dark enough for white text and for headings on white paper */
export const CV_ACCENTS: Record<CvAccent, { label: string; color: string }> = {
  petrol: { label: 'Petrolio', color: '#1f5f6b' },
  blue: { label: 'Blu', color: '#24508f' },
  green: { label: 'Verde', color: '#2f6b3a' },
  plum: { label: 'Prugna', color: '#6b2f5e' },
  grey: { label: 'Grigio', color: '#3d4148' },
};

/** The headings, gender-neutral */
export const CV_HEADINGS = {
  it: {
    profile: 'Profilo', experience: 'Esperienze di lavoro', education: 'Istruzione e formazione', languages: 'Lingue',
    certificates: 'Patenti e attestati', availability: 'Disponibilità', contacts: 'Contatti',
    consent: 'Autorizzo il trattamento dei dati personali contenuti nel CV ai sensi del Regolamento UE 2016/679 (GDPR).',
  },
  en: {
    profile: 'Profile', experience: 'Work experience', education: 'Education and training', languages: 'Languages',
    certificates: 'Licences and certificates', availability: 'Availability', contacts: 'Contacts',
    consent: 'I authorise the processing of the personal data in this CV under Regulation (EU) 2016/679 (GDPR).',
  },
} as const;

/** A new CV: the name from the profile, the rest empty */
export function emptyCv(name = ''): CvDoc {
  return {
    name, headline: '', email: '', phone: '', town: '', summary: '', experiences: [], education: [], languages: [],
    certificates: [], availability: '', consent: true, template: 'single', accent: 'petrol', photo: false, lang: 'it', updatedAt: '',
  };
}

type Loose = Record<string, unknown>;
const isObj = (v: unknown): v is Loose => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const hidden = (v: Loose) => (v.hidden === true ? { hidden: true } : {});
/** An id unlike the others: kept when it is a short plain word, else made from the position */
export const idOf = (v: Loose, prefix: string, i: number, used: Set<string>) => {
  const own = typeof v.id === 'string' && /^[\w-]{1,40}$/.test(v.id) && !used.has(v.id) ? v.id : undefined;
  let id = own ?? `${prefix}-${i + 1}`;
  for (let n = 2; used.has(id); n++) id = `${prefix}-${i + 1}-${n}`;
  used.add(id);
  return id;
};

/**
 * An id never used before: a deleted job's would give its pay to the next one. Short, because the AI copies a job's back
 * («CV per questo annuncio»); not crypto.randomUUID, missing on a phone that opens Job Radar over plain http
 */
export function newId(prefix: string, taken: { has(id: string): boolean }): string {
  for (;;) {
    const id = `${prefix}-${Math.random().toString(36).slice(2, 8).padEnd(6, '0')}`;
    if (!taken.has(id)) return id;
  }
}

function points(v: unknown, max: number): CvPoint[] {
  return list(v, max)
    .map((p) => (typeof p === 'string' ? { text: p } : isObj(p) ? { text: p.text, ...hidden(p) } : { text: '' }))
    .map((p) => ({ ...p, text: str(p.text, CV_LIMITS.point) }))
    .filter((p) => p.text);
}

/**
 * A CV as sent by the page or written by the AI, made safe to keep: every field there, each text trimmed and cut to
 * its length, empty entries dropped, ids unique. Never fails: what doesn't fit is left out
 */
export function cleanCv(body: unknown): CvDoc {
  const b = isObj(body) ? body : {};
  const line = (v: unknown) => str(v, CV_LIMITS.line);
  const usedExp = new Set<string>();
  const experiences: CvExperience[] = list(b.experiences, CV_LIMITS.experiences).filter(isObj).map((e, i) => ({
    id: idOf(e, 'exp', i, usedExp), role: line(e.role), employer: line(e.employer), place: line(e.place), from: str(e.from, 40),
    to: str(e.to, 40), points: points(e.points, CV_LIMITS.points), ...hidden(e),
  })).filter((e) => e.role || e.employer);
  const usedSchool = new Set<string>();
  const education: CvSchool[] = list(b.education, CV_LIMITS.education).filter(isObj).map((e, i) => ({
    id: idOf(e, 'edu', i, usedSchool), title: line(e.title), school: line(e.school), place: line(e.place), from: str(e.from, 40),
    to: str(e.to, 40), ...hidden(e),
  })).filter((e) => e.title || e.school);
  const fallback = emptyCv();
  return {
    name: line(b.name), headline: line(b.headline), email: str(b.email, 120), phone: str(b.phone, 40), town: line(b.town),
    summary: typeof b.summary === 'string' ? b.summary.trim().slice(0, CV_LIMITS.summary) : '',
    experiences,
    education,
    languages: list(b.languages, CV_LIMITS.languages).filter(isObj).map((l) => ({ name: str(l.name, 40), level: str(l.level, 60) }))
      .filter((l) => l.name),
    certificates: points(b.certificates, CV_LIMITS.certificates),
    availability: line(b.availability),
    consent: b.consent !== false,
    template: CV_TEMPLATES.includes(b.template as CvTemplate) ? (b.template as CvTemplate) : fallback.template,
    accent: Object.hasOwn(CV_ACCENTS, b.accent as string) ? (b.accent as CvAccent) : fallback.accent,
    photo: b.photo === true,
    lang: b.lang === 'en' ? 'en' : 'it',
    updatedAt: typeof b.updatedAt === 'string' ? b.updatedAt.slice(0, 40) : '',
  };
}

/** The CV as text, for the AI to read: without the contacts, which it doesn't need, and what isn't «Nel PDF» */
export function cvDocText(doc: CvDoc): string {
  const line = (...parts: string[]) => parts.filter(Boolean).join(', ');
  const shown = <T extends { hidden?: boolean }>(items: T[]) => items.filter((x) => !x.hidden);
  const dated = (e: CvExperience | CvSchool, what: string) => line([e.from, e.to].filter(Boolean).join(' – '), what, e.place);
  return [
    line(doc.headline, doc.town), doc.summary,
    ...shown(doc.experiences).flatMap((e) => [dated(e, line(e.role, e.employer)), ...shown(e.points).map((p) => `- ${p.text}`)]),
    ...shown(doc.education).map((e) => dated(e, line(e.title, e.school))),
    line(...doc.languages.map((l) => `${l.name} ${l.level}`.trim())), ...shown(doc.certificates).map((c) => c.text), doc.availability,
  ].filter(Boolean).join('\n');
}

/** What the AI answers for «CV per questo annuncio»: only an order, by id and by position */
export interface CvOrder {
  experiences?: unknown;
  points?: unknown;
}

/** `wanted` first (the known ones, once each), then the rest in their order */
function reorder<T>(items: readonly T[], key: (t: T) => string, wanted: unknown): T[] {
  const keys = Array.isArray(wanted) ? wanted.filter((k): k is string => typeof k === 'string') : [];
  const first = [...new Set(keys)].map((k) => items.find((t) => key(t) === k)).filter((t): t is T => t !== undefined);
  return [...first, ...items.filter((t) => !first.includes(t))];
}

const expName = (e: CvExperience) => [e.role, e.employer].filter(Boolean).join(' – ');

/**
 * «CV per questo annuncio»: the experiences and each one's points in the order the AI picked, and what moved, in
 * words. Only an order is taken from the answer: every text is the person's own, and nothing is added or dropped
 */
export function cvInOrder(doc: CvDoc, order: CvOrder): { doc: CvDoc; changes: string[] } {
  const changes: string[] = [];
  const experiences = reorder(doc.experiences, (e) => e.id, order.experiences);
  const top = experiences[0];
  if (top && top !== doc.experiences[0]) changes.push(`Prima esperienza: «${expName(top)}».`);
  const byExp = isObj(order.points) ? order.points : {};
  const withPoints = experiences.map((e) => {
    const idx = Array.isArray(byExp[e.id]) ? (byExp[e.id] as unknown[]).filter((n): n is number => Number.isInteger(n)) : [];
    const pts = reorder(e.points.map((p, i) => ({ p, i })), (x) => String(x.i), idx.map(String)).map((x) => x.p);
    if (pts[0] && pts[0] !== e.points[0]) changes.push(`In «${expName(e)}», messo per primo: «${pts[0].text}».`);
    return { ...e, points: pts };
  });
  if (!changes.length) changes.push("L'ordine va già bene per questo annuncio: niente da spostare.");
  return { doc: { ...doc, experiences: withPoints }, changes };
}
