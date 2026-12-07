// «Il tuo CV» (#264): what the form needs apart from the components (no DOM here: tested in Node). What is hidden
// leaves the sheet but stays in the fields; new entries get an id unlike the others; entries move up and down.

import type { CvDoc, CvExperience, CvSchool } from '../../../../shared/types.ts';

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
  id: freeId('exp', doc.experiences), role: '', employer: '', place: '', from: '', to: '', points: [],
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
