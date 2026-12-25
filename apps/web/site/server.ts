import { matchesCsv } from '../../server/src/export.ts';
import type { ApiBody, ApiError, ApiReply, ApiRoute } from '../../../shared/api.ts';
import { interviewIcs, notesWithPast } from '../../../shared/interview.ts';
import { ARCHIVE_BUCKETS, DEFAULT_FOLLOW_UP_DAYS, searcher, SNOOZE_DAYS } from '../../../shared/rules.ts';
import type { Application, ArchiveBucket, Bucket, Career, CvDoc, ListSort, Match, NotificationList, Profile, QuickFilter, Status } from '../../../shared/types.ts';
import { bucket, filterMatches, listedWhole, placeOf, quickCounts, type Filters } from '../src/lib/matches.ts';

// The server of the demo on the project's page: the answers of `npm run demo` (apps/server/demo/record.ts), given in the
// visitor's browser. What one does with a posting works as in the app and lasts until the page is loaded again; what
// needs a computer (the AI, the searches, the settings) says so.

export interface Recording { at: string; answers: Record<string, unknown> }

interface Asked<K extends ApiRoute> { params: Record<string, string>; query: URLSearchParams; body: ApiBody<K> }
type Answer<K extends ApiRoute> = (asked: Asked<K>) => ApiReply<K>;
/** What the pages read as it was recorded (record.ts has the same list) */
type Recorded = `GET /api/${'auth' | 'settings' | 'models' | 'notifications' | 'companies/refresh' | 'transit/feeds' | 'place-reports' | 'household-ai'
  | `profiles/:id/${'ai' | 'taste' | 'cv-doc' | 'photo' | 'has-from-cv'}`}`;
/** What only the app on a computer can look up: «Nella demo questo non cambia» */
type OnlyInApp = `GET /api/${'areas' | 'route' | 'transit/catalog' | 'telegram/chats' | 'users'}`;
type Read = Extract<ApiRoute, `GET ${string}`>;
/** A new route that reads something stops the types here, until it is given an answer or a place in the lists above */
type Routes = { [K in ApiRoute]?: Answer<K> } & { [K in Exclude<Read, Recorded | OnlyInApp>]: Answer<K> };

/** `status` 501: only here it can't be done, which the app says as a note and not as a failure (useAction.ts) */
class Refused extends Error {
  readonly status: 409 | 501;
  constructor(why: string, status: 409 | 501 = 501) {
    super(why);
    this.status = status;
  }
}
const NEEDS_APP = 'Nella demo questo non cambia: si può fare con Job Radar sul tuo computer.';
const NEEDS_AI = "Qui scrive l'AI, che nella demo non c'è. Con Job Radar sul tuo computer può metterci un minuto.";
const PROFILE = 'Nella demo il profilo resta quello di Alex Rossi. In Job Radar metti il tuo, e la ricerca riparte da lì.';
const refuse = (why: string, status?: 409) => () => {
  throw new Refused(why, status);
};
const DAY = 86_400_000;

/** `posting`: the page an invented posting opens, instead of an address that doesn't exist */
export function demoServer(recording: Recording, posting: string, now = Date.now()) {
  // The postings stay as recent as when they were recorded, whenever the page is opened
  const later = now - Date.parse(recording.at);
  const answers = JSON.parse(JSON.stringify(recording.answers)
    .replace(/(?<=")\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z(?=")/g, (at) => new Date(Date.parse(at) + later).toISOString())
    .replaceAll('https://annunci.example/', `${posting}#`)) as Record<string, unknown>;
  const recorded = <T>(path: string) => answers[path] as T;
  const jobs = new Map(Object.entries(answers).filter(([path]) => path.startsWith('/api/matches/demo/')).map(([, m]) => [(m as Match).jobId, m as Match]));
  const profile = recorded<Profile[]>('/api/profiles')[0]!;

  // An interview stays some days ahead with them, at ten and on a working day; here the visitor's clock is the server's
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  for (const { application } of jobs.values()) {
    if (!application?.interview) continue;
    const day = new Date(application.interview.at);
    day.setHours(10, 0, 0, 0);
    while (day.getDay() % 6 === 0) day.setDate(day.getDate() + 1);
    Object.assign(application.interview, { at: day.toISOString(), zone });
  }

  const iso = (after = 0) => new Date(Date.now() + after).toISOString();
  const sent = (): Application => ({ at: iso(), stage: 'sent', notes: '', remindedAt: null, remindAfter: null, interview: null });
  const job = (params: Record<string, string>): Match => jobs.get(params.jobId!) ?? refuse('Non trovato.', 409)();
  const change = (m: Match, to: Partial<Match>): Match => {
    const next = { ...m, ...to };
    jobs.set(m.jobId, next);
    return next;
  };
  /** As the lists have it, without what only an open posting shows */
  const inList = ({ description: _d, contacts: _c, letter: _l, interview: _i, ...m }: Match): Match => m;
  const all = () => [...jobs.values()].map(inList).sort((a, b) => b.firstSeenAt.localeCompare(a.firstSeenAt));

  const routes: Routes = {
    'GET /api/profiles': () => [profile],
    // Its time in milliseconds isn't among the dates moved above
    'GET /api/status': () => {
      const status = recorded<Status>('/api/status');
      return { ...status, activity: { ...status.activity, at: Date.now() } };
    },
    'PUT /api/profiles/:id': refuse(PROFILE),
    'GET /api/profiles/:id/career': () => ({
      ...recorded<ApiReply<'GET /api/profiles/:id/career'>>('/api/profiles/demo/career'),
      jobs: recorded<{ doc: CvDoc | null }>('/api/profiles/demo/cv-doc').doc?.experiences ?? [],
    }),
    'PUT /api/profiles/:id/career': ({ body }) => {
      const career: Career = { ...body, updatedAt: iso() };
      answers['/api/profiles/demo/career'] = { ...recorded<object>('/api/profiles/demo/career'), career };
      return { career };
    },
    'PUT /api/profiles/:id/cv-doc': ({ body }) => {
      answers['/api/profiles/demo/cv-doc'] = { doc: body };
      return { doc: body, read: false };
    },
    'POST /api/notifications/read': () => (answers['/api/notifications'] = {
      items: recorded<NotificationList>('/api/notifications').items.map((n) => ({ ...n, read: true })), unread: 0,
    }),

    'GET /api/matches': () => ({ ...recorded<ApiReply<'GET /api/matches'>>('/api/matches?profile=demo'), matches: all().filter((m) => listedWhole(m)) }),
    'GET /api/matches/archive': ({ query }) => {
      const text = (name: string) => query.get(name) ?? '';
      const words = text('q').trim();
      const find = searcher(words);
      const rank = new Map([...jobs.values()].map((m) => [m.jobId, words ? find(m, m.description) : 1]));
      const f = {
        bucket: text('bucket') as Bucket, sort: text('sort') as ListSort, since: null, minScore: 0, minNet: profile.minNetMonthly, track: text('track') || 'all',
        place: text('place') || 'all', hideFluff: false, maxKm: Number(text('maxKm')), mode: text('mode') || 'all', country: text('country') || 'all',
        lang: text('lang') || 'all', quick: text('quick').split(',').filter(Boolean) as QuickFilter[],
      } as Filters;
      const found = all().filter((m) => rank.get(m.jobId)! > 0);
      const list = filterMatches(found, f).list.sort((a, b) => rank.get(b.jobId)! - rank.get(a.jobId)!);
      const places = new Map<string, number>();
      for (const m of all().filter((m) => bucket(m) === f.bucket)) places.set(placeOf(m), (places.get(placeOf(m)) ?? 0) + 1);
      const from = Number(text('offset'));
      return {
        matches: list.slice(from, from + Number(text('limit') || 50)), total: list.length, quickCounts: quickCounts(found, f),
        counts: Object.fromEntries(ARCHIVE_BUCKETS.map((b) => [b, all().filter((m) => bucket(m) === b).length])) as Record<ArchiveBucket, number>,
        places: [...places].sort((a, b) => b[1] - a[1]),
      };
    },
    'GET /api/matches/:profileId/:jobId': ({ params }) => job(params),
    'PATCH /api/matches/:profileId/:jobId': ({ params, body: { userState } }) => {
      const m = job(params);
      if (userState === 'expired' && m.userState === 'applied') throw new Refused('Una candidatura non si segna come scaduta', 409);
      return inList(change(m, {
        userState,
        application: userState === 'applied' ? m.application ?? sent() : m.application,
        // Hidden: a weak low rating, gone when it is put back
        rating: userState === 'hidden' ? m.rating ?? { stars: null, reasons: [], note: '', at: iso() } : m.rating?.stars ? m.rating : null,
      }));
    },
    'PUT /api/matches/:profileId/:jobId/rating': ({ params, body }) => inList(change(job(params), { rating: { ...body, at: iso() } })),
    'DELETE /api/matches/:profileId/:jobId/rating': ({ params }) => {
      const m = job(params);
      return inList(change(m, { rating: m.userState === 'hidden' ? { stars: null, reasons: [], note: '', at: iso() } : null }));
    },
    'PUT /api/matches/:profileId/:jobId/application': ({ params, body }) => {
      const m = job(params);
      return inList(change(m, { application: { ...sent(), ...m.application, ...body } }));
    },
    'PUT /api/matches/:profileId/:jobId/application/interview': ({ params, body }) => {
      const m = job(params);
      const app = m.application ?? sent();
      const interview = body.at ? { ...body, at: new Date(body.at).toISOString(), zone, waiting: false } : null;
      return inList(change(m, {
        userState: 'applied', application: { ...app, stage: 'interview', remindAfter: null, interview, notes: notesWithPast(app.notes, app.interview, interview) },
      }));
    },
    'POST /api/matches/:profileId/:jobId/follow-up': ({ params, body }) => {
      const m = job(params);
      if (!m.application) throw new Refused('Candidatura non trovata.', 409);
      const days = body.action === 'later' ? SNOOZE_DAYS : Math.max(1, profile.notify.followUpDays ?? DEFAULT_FOLLOW_UP_DAYS);
      const interview = m.application.interview && { ...m.application.interview, ...(body.action === 'waiting' && { waiting: true }) };
      return inList(change(m, { application: { ...m.application, interview, remindedAt: m.application.remindedAt ?? iso(), remindAfter: iso(days * DAY) } }));
    },
    'PUT /api/matches/:profileId/:jobId/letter': ({ params, body }) => {
      const letter = { ...body, updatedAt: iso(), edited: true };
      change(job(params), { letter });
      return letter;
    },
    'POST /api/matches/:profileId/:jobId/letter': refuse(NEEDS_AI),
    'POST /api/matches/:profileId/:jobId/interview': refuse(NEEDS_AI),
    'POST /api/matches/:profileId/:jobId/cv': refuse(NEEDS_AI),
    'POST /api/profiles/:id/cv-doc/from-cv': refuse(NEEDS_AI),
    'POST /api/profiles/:id/career/comment': refuse(NEEDS_AI),
  };
  const known = Object.entries(routes).map(([key, answer]) => {
    const [method, path] = key.split(' ') as [string, string];
    return { method, at: new RegExp(`^${path.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), answer: answer as (asked: Asked<ApiRoute>) => unknown };
  });

  return (method: string, address: string, body?: unknown): { status: number; answer: unknown } => {
    const [path, search] = address.split('?') as [string, string?];
    try {
      for (const r of known) {
        const found = r.method === method && r.at.exec(path);
        if (!found) continue;
        const params = Object.fromEntries(Object.entries(found.groups ?? {}).map(([k, v]) => [k, decodeURIComponent(v)]));
        // A copy: what the page holds must not change under it
        return { status: 200, answer: structuredClone(r.answer({ params, query: new URLSearchParams(search), body } as Asked<ApiRoute>)) };
      }
      if (method === 'GET' && path in answers) return { status: 200, answer: structuredClone(answers[path]) };
      throw new Refused(NEEDS_APP);
    } catch (err) {
      if (!(err instanceof Refused)) throw err;
      return { status: err.status, answer: { error: err.message } satisfies ApiError };
    }
  };
}

/** No live updates here: the connection opens, then stays quiet */
class QuietEvents extends EventTarget {
  static readonly CLOSED = 2;
  readonly readyState = 1;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    super();
    setTimeout(() => this.onopen?.());
  }
  close() {}
}

/** From now on this page's calls to /api are answered here */
export function install(recording: Recording): void {
  const ask = demoServer(recording, new URL('annuncio.html', document.baseURI).href);
  const outside = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    if (typeof input !== 'string' || !input.startsWith('/api/')) return outside(input, init);
    const { status, answer } = ask(init?.method ?? 'GET', input, typeof init?.body === 'string' ? JSON.parse(init.body) : undefined);
    return Response.json(answer, { status });
  };
  // The links to files of the server's: the postings as a table, an interview for a calendar
  document.addEventListener('click', (e) => {
    const link = (e.target as Element).closest<HTMLAnchorElement>('a[href^="/api/"]');
    if (!link) return;
    e.preventDefault();
    const { matches } = ask('GET', '/api/matches').answer as ApiReply<'GET /api/matches'>;
    const dated = matches.find((m) => m.jobId === new URL(link.href).searchParams.get('job'));
    const file = document.createElement('a');
    file.href = URL.createObjectURL(dated?.application?.interview
      ? new Blob([interviewIcs(dated, dated.application.interview)], { type: 'text/calendar' })
      : new Blob([matchesCsv(matches, ['saved', 'applied'])], { type: 'text/csv' }));
    file.download = dated ? 'colloquio.ics' : 'job-radar-demo.csv';
    file.click();
  }, true);
  window.EventSource = QuietEvents as unknown as typeof EventSource;
}
