// «Il tuo CV» (#264): what the form needs apart from the components (no DOM here: tested in Node). What is hidden
// leaves the sheet but stays in the fields; new entries get an id unlike the others; entries move up and down.

import { cleanCv, emptyCv, newId } from '../../../../shared/cv.ts';
import type { CvDoc, CvExperience, CvForJob, CvSchool } from '../../../../shared/types.ts';

/**
 * «CV per questo annuncio», by profile and posting, also while the AI is at it: it outlives the posting's page, closed to
 * look at another one. A reload forgets it, and so does «Salva il CV»: it was made from the one before
 */
export const madeFor = new Map<string, Promise<CvForJob>>();

/** The sheet's content: hidden experiences, schools and points left out */
export function shownCv(doc: CvDoc): CvDoc {
  return {
    ...doc,
    experiences: doc.experiences.filter((e) => !e.hidden).map((e) => ({ ...e, points: e.points.filter((p) => !p.hidden) })),
    education: doc.education.filter((e) => !e.hidden),
    certificates: doc.certificates.filter((c) => !c.hidden),
  };
}

function freeId(prefix: string, taken: readonly { id: string }[]): string {
  for (let n = taken.length + 1; ; n++) if (!taken.some((t) => t.id === `${prefix}-${n}`)) return `${prefix}-${n}`;
}

export const newExperience = (doc: CvDoc): CvExperience => ({
  id: newId('exp', new Set(doc.experiences.map((e) => e.id))), role: '', employer: '', place: '', from: '', to: '', points: [],
});

export const newSchool = (doc: CvDoc): CvSchool => ({ id: freeId('edu', doc.education), title: '', school: '', place: '', from: '', to: '' });

/** The list with item `i` moved one place up (-1) or down (+1); the same list at either end */
export function moved<T>(list: readonly T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (j < 0 || j >= list.length) return [...list];
  const next = [...list];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

/** Edited since the last save (the time it was saved aside) */
export const cvChanged = (a: CvDoc | null, b: CvDoc | null): boolean =>
  JSON.stringify(a && { ...a, updatedAt: '' }) !== JSON.stringify(b && { ...b, updatedAt: '' });

/** What is picked, not written: it stays as it is when the AI's fields come in */
export const lookOf = ({ consent, template, accent, photo, lang }: CvDoc) => ({ consent, template, accent, photo, lang });

/** Written in since the AI was asked to fill it, when it was as `asked` (null: not begun): the AI's answer would replace that */
export const writtenSince = (now: CvDoc | null, asked: CvDoc | null, name: string): boolean =>
  // (cleaned as a save does: a stray space it took off is not something written)
  now !== null && cvChanged(cleanCv({ ...now, ...lookOf(emptyCv()) }), cleanCv({ ...(asked ?? emptyCv(name)), ...lookOf(emptyCv()) }));

/** The form once a save came back: as saved, or what was written meanwhile, to be saved after it */
export const afterSave = (now: CvDoc | null, sent: CvDoc, saved: CvDoc): CvDoc =>
  (now && now !== sent ? { ...now, updatedAt: saved.updatedAt } : saved);
