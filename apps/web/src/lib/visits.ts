// "New since your last visit": when the list was last open in this browser, per profile. A visit
// ends after VISIT_GAP without the page open, so a reload or a quick look away keeps the same jobs
// marked as new. Kept in localStorage (this browser only); without it nothing is marked new.

const VISIT_GAP = 30 * 60_000;

interface Visit {
  /** Jobs first seen after this are new in the current visit (null: first visit, nothing new) */
  since: string | null;
  /** Last time the list was open */
  at: string;
}

const key = (profileId: string) => `job-radar:visit:${profileId}`;

function read(profileId: string): Visit | null {
  try {
    const v = JSON.parse(localStorage.getItem(key(profileId)) ?? 'null') as Visit | null;
    return v && typeof v.at === 'string' ? v : null;
  } catch {
    return null;
  }
}

function write(profileId: string, v: Visit) {
  try {
    localStorage.setItem(key(profileId), JSON.stringify(v));
  } catch {
    // storage blocked: nothing is remembered
  }
}

/** Start (or continue) a visit: the time after which jobs count as new, null when none do */
export function startVisit(profileId: string): string | null {
  const prev = read(profileId);
  const since = !prev ? null : Date.now() - Date.parse(prev.at) > VISIT_GAP ? prev.at : prev.since;
  write(profileId, { since, at: new Date().toISOString() });
  return since;
}

/** The list is still open and in view: the visit goes on */
export function touchVisit(profileId: string) {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  const prev = read(profileId);
  write(profileId, { since: prev?.since ?? null, at: new Date().toISOString() });
}
