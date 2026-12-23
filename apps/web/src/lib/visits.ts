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

// The postings whose page was opened from here («Apri sul sito»), per profile: the card and the open posting keep their
// line «Hai mandato il CV?» after a reload (#248). The newest OPENED_MAX only, in this browser only; without storage,
// until the page closes.

const OPENED_MAX = 300;
const openedKey = (profileId: string) => `job-radar:opened:${profileId}`;
/** The last list read, by its text: a hundred cards ask one after another */
let parsed: { raw: string; ids: Set<string> } | null = null;

function opened(profileId: string): Set<string> {
  try {
    const raw = localStorage.getItem(openedKey(profileId)) ?? '[]';
    if (parsed?.raw !== raw) {
      const list: unknown = JSON.parse(raw);
      parsed = { raw, ids: new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []) };
    }
    return parsed.ids;
  } catch {
    return new Set();
  }
}

/** Opened since the page is, kept also without storage; and who draws it, told of each new one (useOpened) */
const openedHere = new Set<string>();
const watchers = new Set<() => void>();
export function onOpened(changed: () => void): () => void {
  watchers.add(changed);
  return () => void watchers.delete(changed);
}

/** The posting's page was opened from here, in this browser */
export const wasOpened = (profileId: string, jobId: string): boolean => openedHere.has(`${profileId}|${jobId}`) || opened(profileId).has(jobId);

/** Remembers that the posting's page was opened from here (the newest last, the oldest dropped past OPENED_MAX) */
export function markOpened(profileId: string, jobId: string) {
  openedHere.add(`${profileId}|${jobId}`);
  const ids = [...opened(profileId)].filter((id) => id !== jobId);
  ids.push(jobId);
  try {
    localStorage.setItem(openedKey(profileId), JSON.stringify(ids.slice(-OPENED_MAX)));
  } catch {
    // storage blocked: remembered until the page closes
  }
  for (const changed of watchers) changed();
}
