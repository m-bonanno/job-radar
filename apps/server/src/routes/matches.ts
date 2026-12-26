import type { FastifyInstance } from 'fastify';
import {
  assumedShift, BUCKETS, COUNTRY_FILTERS, DEFAULT_COMMUTE, LANGUAGE_FILTERS, MODE_FILTERS, parseHHMM,
  PLACE_REPORT_LIMITS, QUICK_FILTERS, SNOOZE_DAYS, SORTS,
} from '../../../../shared/rules.ts';
import type { ExportQuery, InterviewFileQuery, ServerRoute } from '../../../../shared/api.ts';
import { dayIn, interviewIcs } from '../../../../shared/interview.ts';
import type { PlaceReportInput, TransitDay } from '../../../../shared/types.ts';
import { anotherInterview, applicationUpdate, followUpDays, interviewInput, saveNextInterview } from '../applications.ts';
import { syncButtons } from '../bot.ts';
import {
  exclusionCounts, getJob, languageExclusionCounts, getMatch, getWorkplaceRow, listArchive, listMatches, putOffFollowUp, removeRating, cvDocOf, saveInterview, saveLetter, saveRating,
  seenPlaces, setApplication, setManualWorkplace, setUserState, waitAfterInterview,
} from '../db.ts';
import { broadcast } from '../events.ts';
import { matchesCsv } from '../export.ts';
import { MAPS_DOWN } from '../geo.ts';
import { editedLetter, letterStyle, writeLetter } from '../letter.ts';
import { interviewMessage, writeInterviewPrep } from '../interview.ts';
import { cvForJob } from '../cvDoc.ts';
import { chatOf, sendTelegram, telegramReady } from '../telegram.ts';
import { placeAlone } from '../filters.ts';
import { log } from '../log.ts';
import { forgetAnswered } from '../notifications.ts';
import { errorText, failure, telegramPlain } from '../plainError.ts';
import { reportPlace } from '../placeReports.ts';
import { getProfile, listProfiles } from '../profiles.ts';
import { aiNotReady, aiReadyFor, withProfileLlm } from '../scorer.ts';
import { ratingInput, ratingsChanged, userStateChanged } from '../taste.ts';
import { visibleProfiles } from '../tenancy.ts';
import { loadNetwork } from '../transit/timetable.ts';
import type { UserState } from '../types.ts';
import { geocodeManual, interviewPoint, itineraries, resolveWorkplace, updateBusMinutes, updateDistance } from '../workplace.ts';

/** Most jobs one archive request returns (the UI asks 50 at a time, or the ones it shows again after a change) */
const ARCHIVE_MAX = 2000;
const whole = (v: string | undefined, max: number) => Math.min(Math.max(Math.floor(Number(v) || 0), 0), max);

const USER_STATES: readonly UserState[] = ['new', 'saved', 'applied', 'hidden', 'expired'];
const TRANSIT_DAYS: readonly TransitDay[] = ['weekday-school', 'weekday-holiday', 'saturday', 'sunday'];

/** The jobs of a profile: lists, the archive, one job, its state, application, letter, workplace, itinerary, place report */
export function matchRoutes(app: FastifyInstance): void {
  // Saved jobs and applications as a CSV download (?states=saved,applied)
  app.get<{ Querystring: Partial<ExportQuery> }>('/api/export.csv', async (req, reply) => {
    const profile = getProfile(req.query.profile ?? '');
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const states = (req.query.states ?? 'saved,applied').split(',')
      .filter((s): s is UserState => s === 'saved' || s === 'applied');
    const date = new Date().toISOString().slice(0, 10);
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="job-radar-${profile.id}-${date}.csv"`)
      .send(matchesCsv(listMatches(profile.id), states.length ? states : ['saved', 'applied']));
  });

  // The next interview as a file for the person's calendar (a download link, as the CSV)
  app.get<{ Querystring: Partial<InterviewFileQuery> }>('/api/interview.ics', async (req, reply) => {
    const match = getMatch(req.query.job ?? '', req.query.profile ?? '');
    const interview = match?.application?.interview;
    if (!interview) return reply.code(404).send({ error: 'Non trovato.' });
    return reply
      .header('Content-Type', 'text/calendar; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="colloquio.ics"')
      .send(interviewIcs(match, interview));
  });

  // Saved jobs, applications and "Da vedere" whole; the archive page by page (below)
  app.get<ServerRoute<'GET /api/matches'>>('/api/matches', async (req) => {
    const profileId = req.query.profile ?? visibleProfiles(req.person, listProfiles())[0]?.id;
    if (!profileId) return { matches: [], seenPlaces: [], exclusions: {}, languageExclusions: {} };
    return {
      // The places as an accepted zone is kept, or they would be offered again once accepted
      matches: listMatches(profileId), seenPlaces: [...new Set(seenPlaces(profileId).map(placeAlone))], exclusions: exclusionCounts(profileId),
      languageExclusions: languageExclusionCounts(profileId),
    };
  });

  app.get<ServerRoute<'GET /api/matches/archive'>>('/api/matches/archive', async (req, reply) => {
    const q = req.query;
    const profile = getProfile(q.profile ?? '');
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const bucket = BUCKETS.find((b) => b === q.bucket);
    if (!bucket) return reply.code(400).send({ error: 'Elenco non valido.' });
    return listArchive(profile.id, {
      bucket,
      sort: SORTS.find((s) => s === q.sort) ?? 'score',
      track: q.track?.slice(0, 100),
      place: q.place?.slice(0, 200),
      maxKm: whole(q.maxKm, 1000),
      query: q.q?.slice(0, 200),
      // "address,pay": the quick filters on (unknown names are left out)
      quick: QUICK_FILTERS.filter((k) => String(q.quick ?? '').split(',').includes(k)),
      // Unknown values: any
      work: {
        mode: MODE_FILTERS.find((k) => k === q.mode) ?? 'all',
        country: COUNTRY_FILTERS.find((k) => k === q.country) ?? 'all',
        lang: LANGUAGE_FILTERS.find((k) => k === q.lang) ?? 'all',
      },
      offset: whole(q.offset, Number.MAX_SAFE_INTEGER),
      limit: whole(q.limit ?? '50', ARCHIVE_MAX),
      minNet: profile.minNetMonthly,
    });
  });

  app.get<ServerRoute<'GET /api/matches/:profileId/:jobId'>>('/api/matches/:profileId/:jobId', async (req, reply) => {
    const match = getMatch(req.params.jobId, req.params.profileId, true);
    return match ?? reply.code(404).send({ error: 'Non trovato.' });
  });

  // Cover letter for one job: written by the local AI (can take a minute), then editable
  app.post<ServerRoute<'POST /api/matches/:profileId/:jobId/letter'>>('/api/matches/:profileId/:jobId/letter', async (req, reply) => {
    const { jobId, profileId } = req.params;
    const profile = getProfile(profileId);
    const job = getJob(jobId);
    if (!profile || !job || !getMatch(jobId, profileId)) return reply.code(404).send({ error: 'Non trovato.' });
    if (!(await aiReadyFor(profileId))) return reply.code(503).send({ error: aiNotReady(profileId, req.person?.role !== 'member') });
    try {
      const letter = await withProfileLlm(profileId, { priority: 'user' }, () => writeLetter(job, profile, letterStyle(req.body)));
      saveLetter(jobId, profileId, letter);
      return letter;
    } catch (err) {
      return reply.code(502).send(failure("La lettera non è riuscita: l'AI non ha risposto come doveva. Riprova tra poco.", err));
    }
  });

  app.put<ServerRoute<'PUT /api/matches/:profileId/:jobId/letter'>>('/api/matches/:profileId/:jobId/letter', async (req, reply) => {
    const { jobId, profileId } = req.params;
    if (!getMatch(jobId, profileId)) return reply.code(404).send({ error: 'Non trovato.' });
    const letter = editedLetter(req.body);
    if (typeof letter === 'string') return reply.code(400).send({ error: letter });
    saveLetter(jobId, profileId, letter);
    return letter;
  });

  // «CV per questo annuncio» (#264): the saved CV, its experiences and points in the order the AI picked; not saved
  app.post<ServerRoute<'POST /api/matches/:profileId/:jobId/cv'>>('/api/matches/:profileId/:jobId/cv', async (req, reply) => {
    const { jobId, profileId } = req.params;
    const profile = getProfile(profileId);
    const job = getJob(jobId);
    if (!profile || !job || !getMatch(jobId, profileId)) return reply.code(404).send({ error: 'Non trovato.' });
    const doc = cvDocOf(profileId);
    if (!doc) return reply.code(400).send({ error: 'Prima prepara «Il tuo CV» nel Profilo, in «Chi sei».' });
    if (!(await aiReadyFor(profileId))) return reply.code(503).send({ error: aiNotReady(profileId, req.person?.role !== 'member') });
    try {
      return await withProfileLlm(profileId, { priority: 'user' }, () => cvForJob(doc, job));
    } catch (err) {
      return reply.code(502).send(failure("Il CV per questo annuncio non è riuscito: l'AI non ha risposto come doveva. Riprova tra poco.", err));
    }
  });

  // «Preparati al colloquio» (#268): the likely questions, from the CV and the posting, by the profile's AI
  app.post<ServerRoute<'POST /api/matches/:profileId/:jobId/interview'>>('/api/matches/:profileId/:jobId/interview', async (req, reply) => {
    const { jobId, profileId } = req.params;
    const profile = getProfile(profileId);
    const job = getJob(jobId);
    if (!profile || !job || !getMatch(jobId, profileId)) return reply.code(404).send({ error: 'Non trovato.' });
    if (!(await aiReadyFor(profileId))) return reply.code(503).send({ error: aiNotReady(profileId, req.person?.role !== 'member') });
    try {
      const prep = await withProfileLlm(profileId, { priority: 'user' }, () => writeInterviewPrep(job, profile));
      saveInterview(jobId, profileId, prep);
      return prep;
    } catch (err) {
      return reply.code(502).send(failure("Le domande non sono riuscite: l'AI non ha risposto come doveva. Riprova tra poco.", err));
    }
  });

  // The whole page to the profile's Telegram chat, where the alerts go: to read it on the way
  app.post<ServerRoute<'POST /api/matches/:profileId/:jobId/interview/telegram'>>(
    '/api/matches/:profileId/:jobId/interview/telegram',
    async (req, reply) => {
      const { jobId, profileId } = req.params;
      const profile = getProfile(profileId);
      const match = profile && getMatch(jobId, profileId, true);
      if (!profile || !match) return reply.code(404).send({ error: 'Non trovato.' });
      const chat = chatOf(profile);
      if (!telegramReady(profile) || !chat) {
        return reply.code(400).send({ error: 'Telegram non è collegato: collegalo nel Profilo, in «Avvisi».' });
      }
      try {
        await sendTelegram(interviewMessage(match, profile), undefined, chat);
        return { ok: true as const };
      } catch (err) {
        return reply.code(502).send(failure(telegramPlain(errorText(err)), err));
      }
    },
  );

  app.patch<ServerRoute<'PATCH /api/matches/:profileId/:jobId'>>(
    '/api/matches/:profileId/:jobId',
    async (req, reply) => {
      const { jobId, profileId } = req.params;
      const state = req.body?.userState;
      if (typeof state !== 'string' || !USER_STATES.includes(state as UserState)) {
        return reply.code(400).send({ error: 'Stato non valido.' });
      }
      // An application keeps its own state: its timeline and reminders matter more than the posting being closed
      if (state === 'expired' && getMatch(jobId, profileId)?.userState === 'applied') {
        return reply.code(409).send({ error: 'Una candidatura non si segna come scaduta' });
      }
      if (!setUserState(jobId, profileId, state as UserState)) return reply.code(404).send({ error: 'Non trovato.' });
      // Hidden: a weak low rating (put back, or marked as expired: it no longer is)
      userStateChanged(getMatch(jobId, profileId));
      const match = getMatch(jobId, profileId);
      forgetAnswered(match);
      broadcast('match', match);
      void syncButtons(jobId, profileId);
      return match;
    },
  );

  // «Ti piace?»: stars and why, kept with what the posting is now (the AI learns from them: taste.ts)
  app.put<ServerRoute<'PUT /api/matches/:profileId/:jobId/rating'>>(
    '/api/matches/:profileId/:jobId/rating',
    async (req, reply) => {
      const { jobId, profileId } = req.params;
      const before = getMatch(jobId, profileId);
      if (!before) return reply.code(404).send({ error: 'Non trovato.' });
      const input = ratingInput(req.body, before.userState === 'hidden');
      if (typeof input === 'string') return reply.code(400).send({ error: input });
      saveRating(before, input);
      const match = getMatch(jobId, profileId)!;
      broadcast('match', match);
      ratingsChanged(profileId);
      // The stars under its Telegram message follow
      void syncButtons(jobId, profileId);
      return match;
    },
  );

  app.delete<ServerRoute<'DELETE /api/matches/:profileId/:jobId/rating'>>(
    '/api/matches/:profileId/:jobId/rating',
    async (req, reply) => {
      const { jobId, profileId } = req.params;
      if (!getMatch(jobId, profileId)) return reply.code(404).send({ error: 'Non trovato.' });
      const changed = removeRating(profileId, jobId);
      const match = getMatch(jobId, profileId)!;
      if (changed) {
        broadcast('match', match);
        ratingsChanged(profileId);
        void syncButtons(jobId, profileId);
      }
      return match;
    },
  );

  // Follow-up of an application: the day it was sent, where it stands, notes
  app.put<ServerRoute<'PUT /api/matches/:profileId/:jobId/application'>>(
    '/api/matches/:profileId/:jobId/application',
    async (req, reply) => {
      const { jobId, profileId } = req.params;
      const before = getMatch(jobId, profileId)?.application;
      const app = before && applicationUpdate(before, req.body);
      if (typeof app === 'string') return reply.code(400).send({ error: app });
      if (!app || !setApplication(jobId, profileId, app)) return reply.code(404).send({ error: 'Candidatura non trovata.' });
      if (app.stage === 'interview' && before.stage !== 'interview') anotherInterview(jobId, profileId);
      const match = getMatch(jobId, profileId);
      forgetAnswered(match);
      broadcast('match', match);
      return match;
    },
  );

  // The next interview (#377): a saved posting becomes an application with it
  app.put<ServerRoute<'PUT /api/matches/:profileId/:jobId/application/interview'>>(
    '/api/matches/:profileId/:jobId/application/interview',
    async (req, reply) => {
      const { jobId, profileId } = req.params;
      const next = interviewInput(req.body);
      if (typeof next === 'string') return reply.code(400).send({ error: next });
      if (!saveNextInterview(jobId, profileId, next)) return reply.code(404).send({ error: 'Candidatura non trovata.' });
      const match = getMatch(jobId, profileId);
      broadcast('match', match);
      void syncButtons(jobId, profileId);
      return match;
    },
  );

  // «Ho sollecitato» / «Ricordamelo tra 4 giorni» under the nudge of an application waiting for an answer, and «Aspetto
  // risposta» after an interview
  app.post<ServerRoute<'POST /api/matches/:profileId/:jobId/follow-up'>>(
    '/api/matches/:profileId/:jobId/follow-up',
    async (req, reply) => {
      const { jobId, profileId } = req.params;
      const action = req.body?.action;
      if (action !== 'done' && action !== 'later' && action !== 'waiting') return reply.code(400).send({ error: 'Richiesta non valida.' });
      const profile = getProfile(profileId);
      if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
      const days = action === 'later' ? SNOOZE_DAYS : Math.max(1, followUpDays(profile));
      const putOff = action === 'waiting' ? waitAfterInterview : putOffFollowUp;
      if (!putOff(jobId, profileId, days)) return reply.code(404).send({ error: 'Candidatura non trovata.' });
      const match = getMatch(jobId, profileId);
      forgetAnswered(match);
      broadcast('match', match);
      return match;
    },
  );

  // ---- "Come arrivare" -------------------------------------------------------

  app.get<ServerRoute<'GET /api/route'>>(
    '/api/route',
    async (req, reply) => {
      const profile = getProfile(req.query.profile ?? '');
      if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
      const row = req.query.job ? getWorkplaceRow(req.query.job, profile.id) : undefined;
      if (!row) return reply.code(404).send({ error: 'Annuncio non trovato.' });
      const day = (req.query.day ?? profile.commute?.day ?? DEFAULT_COMMUTE.day) as TransitDay;
      if (!TRANSIT_DAYS.includes(day)) return reply.code(400).send({ error: 'Giorno non valido.' });
      const shift = assumedShift(profile.commute, row.part_time === 1, day);
      const start = parseHHMM(req.query.start ?? shift.start);
      const end = parseHHMM(req.query.end ?? shift.end);
      if (start === undefined || end === undefined) return reply.code(400).send({ error: 'Orari nel formato HH:MM.' });
      if (end <= start) return reply.code(400).send({ error: "l'uscita deve essere dopo l'entrata" });
      const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      const base = { day, start: hhmm(start), end: hhmm(end), outbound: [], back: [] };

      if (!profile.home || profile.home.lat === undefined) {
        return { ...base, workplace: null, outboundNote: "Manca l'indirizzo di casa: scrivilo nel Profilo, sezione Dove." };
      }
      // The interview somewhere else (an agency's office): the posting's own distance and buses stay as they are
      const interview = req.query.interview === '1' ? getMatch(row.job_id, profile.id)?.application?.interview : null;
      const elsewhere = interview?.mode === 'place' ? interview.where : '';
      let work;
      if (elsewhere) {
        try {
          work = await interviewPoint(row, profile, elsewhere);
        } catch (err) {
          log('[interview] map:', errorText(err));
          return { ...base, workplace: null, outboundNote: MAPS_DOWN };
        }
        if (!work) {
          return { ...base, workplace: null, outboundNote: `Non trovo «${elsewhere}» sulla mappa: lascia solo via, numero civico, CAP e città.` };
        }
      } else {
        // Someone is waiting: the map at its normal pace (not the background one), the AI before the scorer
        work = await resolveWorkplace(row, profile, 'user');
        const fresh = getWorkplaceRow(row.job_id, profile.id) ?? row;
        if (!work) {
          return { ...base, workplace: null, outboundNote: 'Non so dove si trova il posto di lavoro: scrivi l\'indirizzo qui sotto.' };
        }
        updateDistance(profile, fresh, work);
        updateBusMinutes(profile, fresh, work);
      }
      const { lat, lon, ...rest } = work;
      const workplace = { ...rest, lat, lon };
      const net = loadNetwork();
      const on = interview ? dayIn(Date.parse(interview.at), interview.zone) : undefined;
      const r = net ? itineraries(profile, work, day, start, end, false, on) : null;
      if (!net || !r) {
        return { ...base, workplace, outboundNote: 'Orari degli autobus non ancora importati (npm run transit:import).' };
      }
      return {
        ...base, workplace, outbound: r.outbound, back: r.back, outboundNote: r.outboundNote, backNote: r.backNote,
        timetable: net.sources.join(' · '),
      };
    },
  );

  app.put<ServerRoute<'PUT /api/matches/:profileId/:jobId/workplace'>>(
    '/api/matches/:profileId/:jobId/workplace',
    async (req, reply) => {
      const { jobId, profileId } = req.params;
      const profile = getProfile(profileId);
      const row = profile ? getWorkplaceRow(jobId, profileId) : undefined;
      if (!profile || !row) return reply.code(404).send({ error: 'Non trovato.' });
      const raw = req.body?.address;
      if (raw !== undefined && typeof raw !== 'string') return reply.code(400).send({ error: 'Indirizzo non valido.' });
      const address = (raw ?? '').trim().slice(0, 200);
      if (!address) {
        setManualWorkplace(jobId, profileId, null, null);
      } else {
        let coords;
        try {
          coords = await geocodeManual(address, row, profile);
        } catch (err) {
          log('[workplace]', err instanceof Error ? err.message : err);
          return reply.code(502).send({ error: MAPS_DOWN });
        }
        if (!coords) return reply.code(400).send({ error: 'Indirizzo non trovato: controlla via, numero civico, CAP e città' });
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

  // «Posizione sbagliata?»: what is wrong, with what the app used, for Stato. The right address, if any, the page
  // saves right after with the route above (the immediate fix), so the report keeps what was there before.
  app.post<ServerRoute<'POST /api/matches/:profileId/:jobId/place-report'>>(
    '/api/matches/:profileId/:jobId/place-report',
    async (req, reply) => {
      const profile = getProfile(req.params.profileId);
      if (!profile) return reply.code(404).send({ error: 'Non trovato.' });
      const b = (req.body ?? {}) as Partial<Record<keyof PlaceReportInput, unknown>>;
      const { address = '', note = '' } = b;
      if (typeof address !== 'string' || typeof note !== 'string') return reply.code(400).send({ error: 'Segnalazione non valida.' });
      const input: PlaceReportInput = {
        place: b.place === true, km: b.km === true, bus: b.bus === true,
        address: address.trim().slice(0, PLACE_REPORT_LIMITS.address), note: note.trim().slice(0, PLACE_REPORT_LIMITS.note),
      };
      if (!input.place && !input.km && !input.bus) return reply.code(400).send({ error: 'Scegli cosa non torna' });
      if (!reportPlace(profile, req.params.jobId, input)) return reply.code(404).send({ error: 'Non trovato.' });
      log(`[place] ${profile.id}: report on ${req.params.jobId}`);
      return { ok: true as const };
    },
  );
}
