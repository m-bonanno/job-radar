import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import Fastify from 'fastify';
import { ARCHIVE_BUCKETS, assumedShift, DEFAULT_COMMUTE, parseHHMM, RESEND_MAX, SCORE_OK, SILENCE_HINT, TRUST_MIN } from '../../../shared/rules.ts';
import type { ArchiveBucket, ArchivePage, AreaPlaces, Match, MatchList, PollResult, RouteResult, Status, TransitDay } from '../../../shared/types.ts';
import fastifyStatic from '@fastify/static';
import { accessHook, isLoopback } from './access.ts';
import { config, VERSION } from './config.ts';
import {
  backupInfo, bestScored, exclusionCounts, getMatch, getSetting, getWorkplaceRow, listArchive, listMatches, markNotified, pendingCount,
  recap, resetMatches, seenPlaces, setApplication, setManualWorkplace, setSetting, setUserState, sourceStatuses, deleteProfileData,
  getJob, saveLetter,
} from './db.ts';
import { loadNetwork } from './transit/timetable.ts';
import { areaPlaces } from './areas.ts';
import { applicationUpdate } from './applications.ts';
import { matchesCsv } from './export.ts';
import { editedLetter, letterStyle, writeLetter } from './letter.ts';
import { addManualJob } from './manual.ts';
import { appSettings, braveKey, telegramToken, updateSettings } from './settings.ts';
import { adzuna, adzunaMinMinutes, adzunaUsage } from './sources/adzuna.ts';
import { braveUsage } from './about.ts';
import { companyRefreshPlan, startCompanyRefresh } from './companyRefresh.ts';
import type { CompanyRefreshScope } from '../../../shared/types.ts';
import { cancelDownload, currentModel, modelLabel, modelsState, removeModel, selectModel, startDownload } from './models.ts';
import { localMidnight } from './time.ts';
import { geocodeManual, itineraries, resolveWorkplace, startWorkplaces, updateBusMinutes, updateDistance } from './workplace.ts';
import { addClient, broadcast } from './events.ts';
import { geocodeAddress, homeCoords, recomputeDistances } from './geo.ts';
import {
  currentActivity, isRunning, msPerPosting, nextRunAt, notifyKey, pushActivity, refilterMatches, reschedule, restartRound, runScorer, scorerState, sources, startPolling, startPruning, triggerPoll, wakeScorer,
} from './pipeline.ts';
import { addCv, createProfile, cvChars, deleteProfile, getProfile, listProfiles, removeCv, saveProfile, validateProfile } from './profiles.ts';
import { llmHealthy, llmIdle, withLlm } from './scorer.ts';
import { chatOf, jobMessage, messageExists, sendTelegram, telegramConfigured, telegramReady } from './telegram.ts';
import { buttonsNote, currentKeyboard, seenChats, sendJobAlert, startBot, syncButtons } from './bot.ts';
import type { Profile, UserState } from './types.ts';
import { log } from './log.ts';
import { forgetInBackups } from './backups.ts';
import { currentProblems, sourceHealth, startHealth } from './health.ts';

const app = Fastify({ logger: false });

// ---- access ----------------------------------------------------------------
// This machine gets in freely; any other device on the network needs the password
// (HTTP Basic auth, the browser shows its own login box). Host, Origin and body type
// checks against DNS rebinding and cross-site requests: see access.ts.

const listensOnNetwork = !isLoopback(config.host) && config.host !== 'localhost';
if (listensOnNetwork && !config.uiPassword) {
  console.error(`HOST=${config.host} apre Job Radar agli altri dispositivi della rete: scrivi una password in UI_PASSWORD nel file .env, oppure rimetti HOST=127.0.0.1.`);
  process.exit(78); // EX_CONFIG: the systemd unit doesn't restart on it
}

app.addHook('onRequest', accessHook);

// No other site may frame the UI (from this PC it needs no password: clickjacking), sniff types or get a referrer
app.addHook('onSend', async (_req, reply) => {
  // The page shows text and links from postings: only this server's own scripts, styles, images and calls
  reply.header('Content-Security-Policy', [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:",
    "connect-src 'self'", "font-src 'self'", "manifest-src 'self'", "form-action 'self'",
    "frame-ancestors 'none'", "base-uri 'self'", "object-src 'none'",
  ].join('; '));
  reply.header('X-Frame-Options', 'DENY');
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('Referrer-Policy', 'no-referrer');
});

// ---- API -------------------------------------------------------------------

app.get('/api/profiles', async () => listProfiles());

// New profile from a name, a town and the jobs to look for; the rest is edited in the Profile tab
app.post<{ Body: unknown }>('/api/profiles', async (req, reply) => {
  const profile = createProfile(req.body);
  if (typeof profile === 'string') return reply.code(400).send({ error: profile });
  return profile;
});

// Saved jobs and applications as a CSV download (?states=saved,applied)
app.get<{ Querystring: { profile?: string; states?: string } }>('/api/export.csv', async (req, reply) => {
  const profile = getProfile(req.query.profile ?? '');
  if (!profile) return reply.code(404).send({ error: 'profilo non trovato' });
  const states = (req.query.states ?? 'saved,applied').split(',')
    .filter((s): s is UserState => s === 'saved' || s === 'applied');
  const date = new Date().toISOString().slice(0, 10);
  return reply
    .header('Content-Type', 'text/csv; charset=utf-8')
    .header('Content-Disposition', `attachment; filename="job-radar-${profile.id}-${date}.csv"`)
    .send(matchesCsv(listMatches(profile.id), states.length ? states : ['saved', 'applied']));
});

// Delete a profile: its matches (scores, AI reasons, applications, notes, letters) at once, from the database
// and its copies; its file and uploaded CVs to private/.deleted for 30 days. Jobs shared with other profiles stay.
app.delete<{ Params: { id: string } }>('/api/profiles/:id', async (req, reply) => {
  const profile = getProfile(req.params.id);
  if (!profile) return reply.code(404).send({ error: 'profilo non trovato' });
  deleteProfile(profile);
  deleteProfileData(profile.id);
  const { cleaned, removed } = forgetInBackups(profile.id);
  // Without its id (made from the person's name): the log outlives the profile
  log(`[profiles] a profile was deleted: ${cleaned} database copies cleaned${removed ? `, ${removed} removed` : ''}`);
  return { ok: true };
});

// CV upload (PDF as base64 in JSON: writes stay JSON-only, see access.ts), with how much text was read
app.post<{ Params: { id: string }; Body: unknown }>('/api/profiles/:id/cv', { bodyLimit: 8 * 1024 * 1024 }, async (req, reply) => {
  const profile = getProfile(req.params.id);
  if (!profile) return reply.code(404).send({ error: 'profilo non trovato' });
  const updated = addCv(profile, req.body);
  if (typeof updated === 'string') return reply.code(400).send({ error: updated });
  const file = updated.cvFiles.at(-1)!;
  const chars = await cvChars(file).catch(() => 0);
  return { profile: updated, file, chars };
});

app.post<{ Params: { id: string }; Body: { file?: unknown } | undefined }>('/api/profiles/:id/cv/remove', async (req, reply) => {
  const profile = getProfile(req.params.id);
  if (!profile) return reply.code(404).send({ error: 'profilo non trovato' });
  const updated = removeCv(profile, req.body?.file);
  if (typeof updated === 'string') return reply.code(400).send({ error: updated });
  return updated;
});

// Keys and switches set from the UI (never sent back: only whether they are set)
/** The settings for the UI, with the shortest Adzuna interval its free limit allows */
const settingsView = () => appSettings(Math.ceil(adzunaMinMinutes() / 60), braveUsage());
app.get('/api/settings', async () => settingsView());
// Channels and groups the bot was added to (to pick the channel without typing its id)
app.get('/api/telegram/chats', async () => seenChats());
app.put<{ Body: unknown }>('/api/settings', async (req, reply) => {
  const before = new Map(sources.map((s) => [s.id, s.enabled()]));
  const error = updateSettings(req.body);
  if (error) return reply.code(400).send({ error });
  // A source just switched on (new key, LinkedIn enabled): search now instead of within the hour
  for (const s of sources) if (s.enabled() && !before.get(s.id)) triggerPoll(s);
  // Adzuna's interval changed: its next search follows the new one (shorter or longer)
  if (req.body && typeof req.body === 'object' && 'adzunaEveryHours' in req.body) reschedule('adzuna');
  broadcast('status', {});
  pushActivity();
  return settingsView();
});

// Companies found before the Brave Search key was set: look them up again on request
app.get('/api/companies/refresh', async () => companyRefreshPlan());
app.post<{ Body: { scope?: unknown } | undefined }>('/api/companies/refresh', async (req, reply) => {
  const scope = req.body?.scope;
  if (scope !== 'saved' && scope !== 'good' && scope !== 'all') return reply.code(400).send({ error: 'Scelta non valida' });
  const started = await startCompanyRefresh(scope as CompanyRefreshScope, { onProgress: pushActivity, onRequeued: wakeScorer });
  if (typeof started === 'string') return reply.code(409).send({ error: started });
  return { started };
});

// AI models: catalog, download (in the background, progress in GET), choice, removal
app.get('/api/models', async () => modelsState());
app.post<{ Body: { id?: unknown } | undefined }>('/api/models/download', async (req, reply) => {
  const error = startDownload(req.body?.id);
  return error ? reply.code(400).send({ error }) : modelsState();
});
app.post('/api/models/cancel', async () => {
  cancelDownload();
  return modelsState();
});
app.post<{ Body: { id?: unknown } | undefined }>('/api/models/select', async (req, reply) => {
  const error = selectModel(req.body?.id);
  if (error) return reply.code(400).send({ error });
  wakeScorer();
  return modelsState();
});
app.post<{ Body: { id?: unknown } | undefined }>('/api/models/remove', async (req, reply) => {
  const error = removeModel(req.body?.id);
  return error ? reply.code(400).send({ error }) : modelsState();
});

// Districts and nearby towns of the profile's town (OpenStreetMap, cached): zone suggestions
app.get<{ Querystring: { profile?: string } }>('/api/areas', async (req, reply): Promise<AreaPlaces | undefined> => {
  const profile = getProfile(req.query.profile ?? '');
  if (!profile) return reply.code(404).send({ error: 'profilo non trovato' });
  return areaPlaces(profile.location.searchWhere, profile.location.radiusKm, homeCoords(profile));
});

const HOME_NOT_FOUND = 'Indirizzo non trovato: controlla via e numero civico';
const MAPS_DOWN = 'Servizio mappe non raggiungibile: riprovo più tardi';

/**
 * Give the profile's home its coordinates: the ones already known for the same address,
 * else one lookup of the address (the only time it leaves this machine). Returns a warning
 * for the UI when the address can't be placed.
 */
async function locateHome(profile: Profile, before: Profile | undefined): Promise<string | undefined> {
  const home = profile.home;
  if (!home) return undefined;
  delete home.lat;
  delete home.lon;
  delete home.found;
  const known = before?.home;
  if (known?.address === home.address && known.lat !== undefined && known.lon !== undefined) {
    home.lat = known.lat;
    home.lon = known.lon;
    if (known.found) home.found = known.found;
    return undefined;
  }
  try {
    const place = await geocodeAddress(home.address);
    if (!place) return HOME_NOT_FOUND;
    home.lat = place.lat;
    home.lon = place.lon;
    home.found = place.found;
    return undefined;
  } catch (err) {
    log('[geo] home:', err instanceof Error ? err.message : err);
    return MAPS_DOWN;
  }
}

app.put<{ Params: { id: string }; Body: unknown }>('/api/profiles/:id', async (req, reply) => {
  const before = getProfile(req.params.id);
  if (!before) return reply.code(404).send({ error: 'profilo non trovato' });
  const profile = validateProfile(req.body, before.id);
  if (typeof profile === 'string') return reply.code(400).send({ error: profile });
  // Coordinates never come from the client: kept for the same address, else looked up again
  const homeWarning = await locateHome(profile, before);
  saveProfile(profile);
  const homeKey = (p: Profile) => JSON.stringify(p.home ?? null);
  if (homeKey(before) !== homeKey(profile)) void recomputeDistances(profile);

  // Alerts switched on: remember when, so only jobs found from now on are sent
  if (profile.notify.telegram && (!before.notify.telegram || !getSetting(notifyKey(profile.id)))) {
    setSetting(notifyKey(profile.id), new Date().toISOString());
  }
  // Re-run the rule filters on every job with the new settings
  refilterMatches(profile);

  // New searches (queries, search place or radius): poll the sources now instead of waiting.
  // LinkedIn is skipped when it ran in the last 20 minutes or is paused.
  const searchKey = (p: Profile) => JSON.stringify([
    p.tracks.map((t) => t.queries), p.location.searchWhere, p.location.radiusKm,
    p.location.allowRemote, p.location.remoteArea, p.travel?.remoteOnly,
  ]);
  const searchChanged = searchKey(before) !== searchKey(profile);
  const enabled = sources.filter((s) => s.enabled());
  const skipped = searchChanged ? enabled.map(triggerPoll).filter((s) => s !== undefined) : [];
  const searchStarted = searchChanged && skipped.length < enabled.length;

  broadcast('jobs', {});
  return { ...profile, searchStarted, skipped, homeWarning };
});

app.post<{ Params: { id: string } }>('/api/profiles/:id/rescore', async (req, reply) => {
  const profile = getProfile(req.params.id);
  if (!profile) return reply.code(404).send({ error: 'profilo non trovato' });
  const count = resetMatches(profile.id);
  restartRound();
  wakeScorer();
  broadcast('jobs', {});
  return { count };
});

// Saved jobs, applications and "Da vedere" whole; the archive page by page (below)
app.get<{ Querystring: { profile?: string } }>('/api/matches', async (req): Promise<MatchList> => {
  const profileId = req.query.profile ?? listProfiles()[0]?.id;
  if (!profileId) return { matches: [], seenPlaces: [], exclusions: {} };
  return { matches: listMatches(profileId), seenPlaces: seenPlaces(profileId), exclusions: exclusionCounts(profileId) };
});

/** Most jobs one archive request returns (the UI asks 50 at a time, or the ones it shows again after a change) */
const ARCHIVE_MAX = 2000;
const whole = (v: string | undefined, max: number) => Math.min(Math.max(Math.floor(Number(v) || 0), 0), max);

app.get<{
  Querystring: { profile?: string; bucket?: string; sort?: string; track?: string; place?: string; maxKm?: string; q?: string; offset?: string; limit?: string };
}>('/api/matches/archive', async (req, reply): Promise<ArchivePage | undefined> => {
  const q = req.query;
  const profile = getProfile(q.profile ?? '');
  if (!profile) return reply.code(404).send({ error: 'profilo non trovato' });
  if (!ARCHIVE_BUCKETS.includes(q.bucket as ArchiveBucket)) return reply.code(400).send({ error: 'elenco non valido' });
  return listArchive(profile.id, {
    bucket: q.bucket as ArchiveBucket,
    sort: q.sort === 'recent' ? 'recent' : 'score',
    track: q.track?.slice(0, 100),
    place: q.place?.slice(0, 200),
    maxKm: whole(q.maxKm, 1000),
    query: q.q?.slice(0, 200),
    offset: whole(q.offset, Number.MAX_SAFE_INTEGER),
    limit: whole(q.limit ?? '50', ARCHIVE_MAX),
  });
});

const USER_STATES: readonly UserState[] = ['new', 'saved', 'applied', 'hidden'];

app.get<{ Params: { jobId: string; profileId: string } }>('/api/matches/:profileId/:jobId', async (req, reply) => {
  const match = getMatch(req.params.jobId, req.params.profileId, true);
  return match ?? reply.code(404).send({ error: 'non trovato' });
});

// A posting added by hand: pasted text and/or a link (read once to check and complete it)
app.post<{ Params: { id: string }; Body: unknown }>('/api/profiles/:id/jobs', { bodyLimit: 256 * 1024 }, async (req, reply) => {
  const profile = getProfile(req.params.id);
  if (!profile) return reply.code(404).send({ error: 'profilo non trovato' });
  if (!(await llmHealthy())) return reply.code(503).send({ error: "L'AI non è pronta: controlla in Stato" });
  try {
    // Someone is waiting: the AI reads it before the scorer's queue
    const result = await withLlm({ priority: 'user' }, () => addManualJob(profile, req.body));
    return typeof result === 'string' ? reply.code(400).send({ error: result }) : result;
  } catch (err) {
    return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Cover letter for one job: written by the local AI (can take a minute), then editable
app.post<{ Params: { jobId: string; profileId: string }; Body: unknown }>('/api/matches/:profileId/:jobId/letter', async (req, reply) => {
  const { jobId, profileId } = req.params;
  const profile = getProfile(profileId);
  const job = getJob(jobId);
  if (!profile || !job || !getMatch(jobId, profileId)) return reply.code(404).send({ error: 'non trovato' });
  if (!(await llmHealthy())) return reply.code(503).send({ error: "L'AI non è pronta: controlla in Stato" });
  try {
    const letter = await withLlm({ priority: 'user' }, () => writeLetter(job, profile, letterStyle(req.body)));
    saveLetter(jobId, profileId, letter);
    return letter;
  } catch (err) {
    return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.put<{ Params: { jobId: string; profileId: string }; Body: unknown }>('/api/matches/:profileId/:jobId/letter', async (req, reply) => {
  const { jobId, profileId } = req.params;
  if (!getMatch(jobId, profileId)) return reply.code(404).send({ error: 'non trovato' });
  const letter = editedLetter(req.body);
  if (typeof letter === 'string') return reply.code(400).send({ error: letter });
  saveLetter(jobId, profileId, letter);
  return letter;
});

app.patch<{ Params: { jobId: string; profileId: string }; Body: { userState?: unknown } | undefined }>(
  '/api/matches/:profileId/:jobId',
  async (req, reply) => {
    const { jobId, profileId } = req.params;
    const state = req.body?.userState;
    if (typeof state !== 'string' || !USER_STATES.includes(state as UserState)) {
      return reply.code(400).send({ error: 'stato non valido' });
    }
    if (!setUserState(jobId, profileId, state as UserState)) return reply.code(404).send({ error: 'non trovato' });
    const match = getMatch(jobId, profileId);
    broadcast('match', match);
    void syncButtons(jobId, profileId);
    return match;
  },
);

// Follow-up of an application: the day it was sent, where it stands, notes
app.put<{ Params: { jobId: string; profileId: string }; Body: unknown }>(
  '/api/matches/:profileId/:jobId/application',
  async (req, reply) => {
    const { jobId, profileId } = req.params;
    const app = applicationUpdate(req.body);
    if (typeof app === 'string') return reply.code(400).send({ error: app });
    if (!setApplication(jobId, profileId, app)) return reply.code(404).send({ error: 'candidatura non trovata' });
    const match = getMatch(jobId, profileId);
    broadcast('match', match);
    return match;
  },
);

// ---- "Come arrivare" ---------------------------------------------------------

const TRANSIT_DAYS: readonly TransitDay[] = ['weekday-school', 'weekday-holiday', 'saturday', 'sunday'];

app.get<{ Querystring: { profile?: string; job?: string; day?: string; start?: string; end?: string } }>(
  '/api/route',
  async (req, reply): Promise<RouteResult | undefined> => {
    const profile = getProfile(req.query.profile ?? '');
    if (!profile) return reply.code(404).send({ error: 'profilo non trovato' });
    const row = req.query.job ? getWorkplaceRow(req.query.job, profile.id) : undefined;
    if (!row) return reply.code(404).send({ error: 'annuncio non trovato' });
    const day = (req.query.day ?? profile.commute?.day ?? DEFAULT_COMMUTE.day) as TransitDay;
    if (!TRANSIT_DAYS.includes(day)) return reply.code(400).send({ error: 'giorno non valido' });
    const shift = assumedShift(profile.commute, row.part_time === 1, day);
    const start = parseHHMM(req.query.start ?? shift.start);
    const end = parseHHMM(req.query.end ?? shift.end);
    if (start === undefined || end === undefined) return reply.code(400).send({ error: 'orari nel formato HH:MM' });
    if (end <= start) return reply.code(400).send({ error: "l'uscita deve essere dopo l'entrata" });
    const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const base = { day, start: hhmm(start), end: hhmm(end), outbound: [], back: [] };

    if (!profile.home || profile.home.lat === undefined) {
      return { ...base, workplace: null, outboundNote: "Manca l'indirizzo di casa: scrivilo nel Profilo, sezione Dove." };
    }
    // Someone is waiting: the map at its normal pace (not the background one), the AI before the scorer
    const work = await resolveWorkplace(row, profile, 'user');
    const fresh = getWorkplaceRow(row.job_id, profile.id) ?? row;
    if (!work) {
      return { ...base, workplace: null, outboundNote: 'Non so dove si trova il posto di lavoro: scrivi l\'indirizzo qui sotto.' };
    }
    updateDistance(profile, fresh, work);
    updateBusMinutes(profile, fresh, work);
    const { lat, lon, ...rest } = work;
    const workplace = { ...rest, lat, lon };
    const net = loadNetwork();
    const r = net ? itineraries(profile, work, day, start, end) : null;
    if (!net || !r) {
      return { ...base, workplace, outboundNote: 'Orari degli autobus non ancora importati (npm run transit:import).' };
    }
    return {
      ...base, workplace, outbound: r.outbound, back: r.back, outboundNote: r.outboundNote, backNote: r.backNote,
      timetable: net.sources.join(' · '),
    };
  },
);

app.put<{ Params: { jobId: string; profileId: string }; Body: { address?: unknown } | undefined }>(
  '/api/matches/:profileId/:jobId/workplace',
  async (req, reply) => {
    const { jobId, profileId } = req.params;
    const profile = getProfile(profileId);
    const row = profile ? getWorkplaceRow(jobId, profileId) : undefined;
    if (!profile || !row) return reply.code(404).send({ error: 'non trovato' });
    const raw = req.body?.address;
    if (raw !== undefined && typeof raw !== 'string') return reply.code(400).send({ error: 'indirizzo non valido' });
    const address = (raw ?? '').trim().slice(0, 200);
    if (!address) {
      setManualWorkplace(jobId, profileId, null, null);
    } else {
      let coords;
      try {
        coords = await geocodeManual(address, row.location);
      } catch (err) {
        log('[workplace]', err instanceof Error ? err.message : err);
        return reply.code(502).send({ error: MAPS_DOWN });
      }
      if (!coords) return reply.code(400).send({ error: 'Indirizzo non trovato: controlla via, numero civico e città' });
      setManualWorkplace(jobId, profileId, address, coords);
    }
    const fresh = getWorkplaceRow(jobId, profileId)!;
    const work = await resolveWorkplace(fresh, profile, false);
    if (work) {
      updateDistance(profile, fresh, work);
      updateBusMinutes(profile, fresh, work);
    }
    const match = getMatch(jobId, profileId);
    broadcast('match', match);
    return match;
  },
);

app.get('/api/status', async (): Promise<Status> => {
  const rows = new Map(sourceStatuses().map((r) => [r.source, r]));
  return {
    version: VERSION,
    llm: { healthy: await llmHealthy(), state: scorerState, model: modelLabel(currentModel()), msPerPosting: msPerPosting() },
    pending: pendingCount(),
    usage: {
      brave: braveKey() ? (({ used, monthly, week, weekly }) => ({ used, max: monthly, week, weekly }))(braveUsage()) : null,
      adzuna: adzuna.enabled() ? adzunaUsage() : null,
    },
    recent: {
      today: recap(localMidnight().toISOString(), SCORE_OK, TRUST_MIN),
      week: recap(new Date(Date.now() - 7 * 86_400_000).toISOString(), SCORE_OK, TRUST_MIN),
    },
    telegram: { configured: telegramConfigured(), token: Boolean(telegramToken()), ...(buttonsNote() && { buttonsNote: buttonsNote() }) },
    transit: { available: loadNetwork() !== null },
    sources: sources.map((s) => {
      const row = rows.get(s.id);
      const next = nextRunAt(s, row?.last_run_at);
      return {
        id: s.id,
        label: s.label,
        enabled: s.enabled(),
        running: isRunning(s.id),
        pollMinutes: s.pollMinutes(),
        lastRunAt: row?.last_run_at ?? null,
        lastOkAt: row?.last_ok_at ?? null,
        lastError: row?.last_error ?? null,
        lastFound: row?.last_found ?? null,
        lastNew: row?.last_new ?? null,
        pausedUntil: s.pausedUntil?.() ? new Date(s.pausedUntil()).toISOString() : null,
        nextRunAt: next,
        health: sourceHealth(s, row, { running: isRunning(s.id), nextRunAt: next }),
      };
    }),
    problems: currentProblems().map((p) => p.text),
    backup: (({ lastAt, count }) => ({ lastAt, count }))(backupInfo()),
    lanUrls: lanUrls(),
    activity: currentActivity(),
  };
});

/** http://192.168.1.20:4317 and the like, when the UI listens on the network (HOST=0.0.0.0) */
function lanUrls(): string[] {
  if (!listensOnNetwork) return [];
  const ips = Object.values(networkInterfaces()).flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal && /^(10|172\.(1[6-9]|2\d|3[01])|192\.168)\./.test(a.address))
    .map((a) => a!.address);
  return [...new Set(ips)].map((ip) => `http://${ip}:${config.port}`);
}

app.post<{ Body: { source?: string } | undefined }>('/api/poll', async (req): Promise<PollResult> => {
  const targets = sources.filter((s) => s.enabled() && (!req.body?.source || s.id === req.body.source));
  const skipped = targets.map(triggerPoll).filter((s) => s !== undefined);
  return { started: targets.filter((t) => !skipped.some((s) => s.id === t.id)).map((t) => t.id), skipped };
});

app.post<{ Body: { profileId: string; jobId?: string } }>('/api/telegram/test', async (req, reply) => {
  const profile = getProfile(req.body?.profileId);
  if (!profile) return reply.code(404).send({ error: 'profilo non trovato' });
  const match = req.body.jobId ? getMatch(req.body.jobId, profile.id) : undefined;
  try {
    await sendTelegram(
      match
        ? jobMessage(match, profile)
        : `👋 Job Radar collegato. Qui arriveranno i nuovi annunci adatti a ${profile.name} (punteggio ≥ ${profile.notify.minScore}).\n${SILENCE_HINT}`,
      undefined,
      chatOf(profile),
    );
    return { ok: true };
  } catch (err) {
    return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Send jobs to the channel again (e.g. after the channel was cleaned up). The bot can't
// read the channel, so this resends the best recent jobs whether or not they were sent before.
// One resend at a time: they run in the background and would otherwise interleave.
let resendRunning = false;

app.post<{ Body: { profileId: string; jobId?: string; days?: number; limit?: number } }>(
  '/api/telegram/resend',
  async (req, reply) => {
    const profile = getProfile(req.body?.profileId);
    if (!profile) return reply.code(404).send({ error: 'profilo non trovato' });
    if (!telegramReady(profile)) return reply.code(400).send({ error: 'Telegram non configurato' });
    if (resendRunning) return reply.code(409).send({ error: 'Invio già in corso' });
    resendRunning = true;
    let toSend: Match[];
    let alreadyThere = 0;
    try {
      const days = Math.min(Math.max(Number(req.body.days) || 3, 1), 14);
      const limit = Math.min(Math.max(Number(req.body.limit) || RESEND_MAX, 1), RESEND_MAX);
      const since = new Date(Date.now() - days * 86_400_000).toISOString();
      const picked = req.body.jobId
        ? [getMatch(req.body.jobId, profile.id)].filter((m) => m !== undefined)
        // best one last, so it ends up at the bottom of the channel
        : bestScored(profile.id, since, profile.notify.minScore, TRUST_MIN, limit).reverse();
      if (req.body.jobId && picked.length === 0) {
        resendRunning = false;
        return reply.code(404).send({ error: 'annuncio non trovato' });
      }

      // Skip jobs whose message is still in the channel. Jobs sent before message ids were
      // stored can't be checked and are sent again.
      toSend = [];
      for (const m of picked) {
        if (m.telegramMessageId && (await messageExists(m.telegramMessageId, currentKeyboard(m), chatOf(profile))) !== false) alreadyThere++;
        else toSend.push(m);
      }
    } catch (err) {
      resendRunning = false;
      throw err;
    }

    // In the background: sendTelegram spaces the messages a few seconds apart
    void (async () => {
      for (const m of toSend) {
        try {
          await sendJobAlert(m, profile);
          broadcast('match', getMatch(m.jobId, profile.id));
        } catch (err) {
          log('[telegram]', err instanceof Error ? err.message : err);
        }
      }
    })().finally(() => {
      resendRunning = false;
    });
    return { count: toSend.length, alreadyThere };
  },
);

app.get('/api/events', (req, reply) => {
  reply.hijack();
  addClient(reply.raw, { type: 'activity', data: currentActivity() });
});

// ---- web UI (production build) ---------------------------------------------

if (existsSync(config.webDist)) {
  await app.register(fastifyStatic, { root: config.webDist });
  app.setNotFoundHandler((req, reply) =>
    req.url.startsWith('/api/') ? reply.code(404).send({ error: 'not found' }) : reply.sendFile('index.html'),
  );
}

await app.listen({ host: config.host, port: config.port });
log(`job-radar ${VERSION} listening on http://${config.host}:${config.port}`);
// Settings that leave a door open: said once at startup, where the person who installed it looks
if (!config.llm.apiKey && /\/\/(127\.0\.0\.1|localhost):8080\b/.test(config.llm.baseUrl)) {
  log('WARNING: LLM_API_KEY is empty: the local AI server accepts requests from any program. Run ./scripts/start.sh again to add one.');
}
if (!config.uiPassword && config.allowedHosts.length && !listensOnNetwork) {
  log('WARNING: ALLOWED_HOSTS is set but UI_PASSWORD is empty: requests through those names are refused until you set one in .env.');
}

startPolling();
startPruning();
startBot();
startHealth();
startWorkplaces(listProfiles, () => scorerState === 'scoring' || !llmIdle());
// The rules may have changed with this version: apply them to the jobs already found
for (const profile of listProfiles()) refilterMatches(profile);
void runScorer();
void initDistances();

/** A home address set by hand in the profile file gets its coordinates once; then distances are brought up to date */
async function initDistances(): Promise<void> {
  for (const profile of listProfiles()) {
    if (!profile.home) continue;
    if (profile.home.lat === undefined) {
      const warning = await locateHome(profile, undefined);
      if (warning) {
        log(`[geo] ${profile.id}: ${warning}`);
        continue;
      }
      saveProfile(profile);
      log(`[geo] ${profile.id}: home located`);
    }
    await recomputeDistances(profile);
  }
}
