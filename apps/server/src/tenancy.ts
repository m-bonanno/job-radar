import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Person, Profile, Status, TelegramChat } from '../../../shared/types.ts';
import { ownerOf, sessionOf, visibleProfileIds } from './db.ts';

// Each person sees only their own profiles (AUTH_MODE=household; #107). Without sign-in there is no person and
// everyone sees everything, as before. An admin also sees the profiles that are nobody's, and manages Job Radar, but
// not the other people's postings, ratings, CVs or letters: «Persone» shows only the profiles' names, to give them
// to someone. The exception is what people send them: the «Posizione sbagliata?» reports, with Stato's counts of
// distances (routes/status.ts).
//
// Every route that names a profile goes through `profileHook` (a preHandler for the whole app): in its path
// (/api/profiles/:id…, :profileId), its query (?profile=) or its body (profileId). A profile that isn't the person's
// answers 404, as one that doesn't exist. test/tenancy.test.ts calls every route of ApiRoutes as another person.

/** May this person see the profile? (undefined: nobody is signed in, AUTH_MODE=none) */
export function canSee(person: Person | undefined, profileId: string): boolean {
  if (!person) return true;
  const owner = ownerOf(profileId);
  return owner === person.id || (owner === null && person.role === 'admin');
}

/** The profiles this person sees, of a list (all of them without sign-in) */
export function visibleProfiles(person: Person | undefined, profiles: Profile[]): Profile[] {
  if (!person) return profiles;
  const mine = visibleProfileIds(person);
  return profiles.filter((p) => mine.has(p.id));
}

/**
 * The chats the bot has seen, as a person may see them: the channels and groups to everyone; a private chat (titled
 * with someone's name or @username) only to an admin, or to the person whose profile (`own`) it is linked to (#168)
 */
export function visibleChats(person: Person | undefined, chats: TelegramChat[], own: Profile[]): TelegramChat[] {
  if (!person || person.role === 'admin') return chats;
  const linked = new Set(own.map((p) => p.notify.chatId).filter(Boolean));
  return chats.filter((c) => c.type !== 'private' || linked.has(c.id));
}

/** Admins only (access.ts), and about any profile: whose it is, and whether it may use the household's key */
const ANY_PROFILE = new Set(['PUT /api/profiles/:id/owner', 'PUT /api/household-ai/profiles/:profileId']);

/** The values a request gives for a profile, wherever it names one (a value may be of any type: it comes from outside) */
function namedProfiles(req: FastifyRequest): unknown[] {
  const route = req.routeOptions.url ?? '';
  const params = (req.params ?? {}) as Record<string, unknown>;
  const query = (req.query ?? {}) as Record<string, unknown>;
  const body = req.body !== null && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
  return [
    route.startsWith('/api/profiles/:id') ? params.id : undefined,
    params.profileId,
    query.profile,
    body.profileId,
  ].filter((v) => v !== undefined);
}

/** Stops a request about a profile that isn't the signed-in person's: 404, the same as a profile that doesn't exist */
export async function profileHook(req: FastifyRequest, reply: FastifyReply) {
  const person = req.person;
  if (!person || ANY_PROFILE.has(`${req.method} ${req.routeOptions.url}`)) return;
  for (const id of namedProfiles(req)) {
    if (typeof id !== 'string' || !canSee(person, id)) return reply.code(404).send({ error: 'Profilo non trovato.' });
  }
}

/**
 * Who a live-updates stream (/api/events) is for, by its session: whether an event about a profile (undefined: about
 * none) may go to it, or 'gone' once the session ended (signed out, a new PIN, the person removed) and the stream
 * should close. Asked at every event, so a profile given to someone else stops at once.
 */
export function sessionAudience(sessionKey: string): (profileId: string | undefined) => boolean | 'gone' {
  return (profileId) => {
    const person = sessionOf(sessionKey)?.person;
    if (!person) return 'gone';
    return profileId === undefined || canSee(person, profileId);
  };
}

/**
 * «Stato» for someone who doesn't manage Job Radar: what the page needs (the AI, the sources on, Telegram, the bus
 * timetables, the status icon in the header), without the counts of everyone's postings, the free limits, the problems,
 * the backups or the addresses for a phone.
 */
export function memberStatus(status: Status): Status {
  const none = { found: 0, filtered: 0, evaluated: 0, good: 0, sent: 0 };
  return {
    ...status,
    usage: { brave: null, adzuna: null },
    recent: { today: none, week: none },
    sources: status.sources.map((s) => ({ ...s, fitsWeek: 0, lastError: null })),
    problems: [],
    backup: { lastAt: null, count: 0 },
    lanUrls: [],
    weakPassword: false,
    // Each person sees their own profile's calls in Profilo
    cloudAi: [],
    // Only who manages Job Radar starts or stops the app
    desktop: null,
  };
}
