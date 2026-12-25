import type { FastifyInstance } from 'fastify';
import type { ServerRoute } from '../../../../shared/api.ts';
import { cleanCv } from '../../../../shared/cv.ts';
import { requirementInfo, requirementsOf } from '../../../../shared/requirements.ts';
import { cvDocFromCv } from '../cvDoc.ts';
import { checkCoords, CV_MAX_BYTES, PHOTO, PROFILE_LIMITS } from '../../../../shared/rules.ts';
import { areaPlaces } from '../areas.ts';
import { forgetInBackups } from '../backups.ts';
import { digestKey } from '../bot.ts';
import {
  cvDocOf, deleteProfileData, dropPhoto, getSetting, photoOf, saveCvDoc, savePhoto, resetMatches, setOwner, setSetting,
} from '../db.ts';
import { broadcast } from '../events.ts';
import { homeCoords, locateHome, pinHome } from '../geo.ts';
import { recomputeDistances } from '../workplace.ts';
import { log } from '../log.ts';
import { aiSetup } from '../models.ts';
import { addManualJob } from '../manual.ts';
import { cleanJpeg } from '../photo.ts';
import { failure } from '../plainError.ts';
import { notifyKey, pollForNewProfile, refilterMatches, restartRound, sources, triggerPoll, wakeScorer } from '../pipeline.ts';
import {
  addCv, createProfile, cvChars, cvPictures, cvText, deleteProfile, getProfile, listProfiles, moveTown, removeCv, saveProfile, uploadedCvText,
  validateProfile,
} from '../profiles.ts';
import { aiNotReady, aiReadyFor, withoutAi, withProfileLlm } from '../scorer.ts';
import { relearnChanged, resetTasteByUser, saveTasteByUser, tasteInput, tasteView } from '../taste.ts';
import { visibleProfiles } from '../tenancy.ts';
import { dayPlus, localDay } from '../time.ts';
import type { Profile } from '../types.ts';

/** Profiles: create, edit, delete, CVs, a posting added by hand, rescoring, zone suggestions */
export function profileRoutes(app: FastifyInstance): void {
  // Signed in (AUTH_MODE=household): only the person's own (tenancy.ts)
  app.get<ServerRoute<'GET /api/profiles'>>('/api/profiles', async (req) => visibleProfiles(req.person, listProfiles()));

  // New profile from a name, a town and the jobs to look for; the rest is edited in the Profile tab
  app.post<ServerRoute<'POST /api/profiles'>>('/api/profiles', async (req, reply) => {
    const profile = createProfile(req.body);
    if (typeof profile === 'string') return reply.code(400).send({ error: profile });
    // Signed in (AUTH_MODE=household): the profile is the person's who made it
    if (req.person) setOwner(profile.id, req.person.id);
    // Its first search now, so «Da vedere» fills within minutes instead of at the sources' next round
    pollForNewProfile();
    return profile;
  });

  // Delete a profile: its matches (scores, AI reasons, applications, notes, letters) at once, from the database
  // and its copies; its JSON and uploaded CVs to private/.deleted for 30 days. Jobs shared with other profiles stay.
  app.delete<ServerRoute<'DELETE /api/profiles/:id'>>('/api/profiles/:id', async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    deleteProfile(profile);
    deleteProfileData(profile.id);
    const { cleaned, removed } = forgetInBackups(profile.id);
    // Without its id: the log outlives the profile, and older ids were made from the person's name
    log(`[profiles] a profile was deleted: ${cleaned} database copies cleaned${removed ? `, ${removed} removed` : ''}`);
    return { ok: true };
  });

  // CV upload (PDF as base64 in JSON: writes stay JSON-only, see access.ts), with how much text was read. The body
  // holds the largest CV allowed (base64: 4 bytes for 3) and room for its name.
  const cvBodyLimit = Math.ceil((CV_MAX_BYTES * 4) / 3) + 1024 * 1024;
  app.post<ServerRoute<'POST /api/profiles/:id/cv'>>('/api/profiles/:id/cv', { bodyLimit: cvBodyLimit }, async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const updated = addCv(profile, req.body);
    if (typeof updated === 'string') return reply.code(400).send({ error: updated });
    const file = updated.cvFiles.at(-1)!;
    const chars = await cvChars(updated.id, file).catch(() => 0);
    return { profile: updated, file, chars };
  });

  app.post<ServerRoute<'POST /api/profiles/:id/cv/remove'>>('/api/profiles/:id/cv/remove', async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const updated = removeCv(profile, req.body?.file);
    if (typeof updated === 'string') return reply.code(400).send({ error: updated });
    return updated;
  });

  // The profile's photo (#337): set by its person from a file or a picture of their CV; no AI and no Telegram gets it
  app.get<ServerRoute<'GET /api/profiles/:id/photo'>>('/api/profiles/:id/photo', async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const photo = photoOf(profile.id);
    return { photo, fromCv: !photo && req.query.cv === '1' ? await cvPictures(profile) : [] };
  });

  app.put<ServerRoute<'PUT /api/profiles/:id/photo'>>('/api/profiles/:id/photo', { bodyLimit: 2 * PHOTO.maxBytes }, async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const jpeg = cleanJpeg(Buffer.from(typeof req.body?.jpeg === 'string' ? req.body.jpeg : '', 'base64'));
    if (typeof jpeg === 'string') return reply.code(400).send({ error: jpeg });
    savePhoto(profile.id, jpeg);
    return { photo: photoOf(profile.id)! };
  });

  app.delete<ServerRoute<'DELETE /api/profiles/:id/photo'>>('/api/profiles/:id/photo', async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    dropPhoto(profile.id);
    return { photo: null };
  });

  // Districts and nearby towns of the profile's town (OpenStreetMap, cached): zone suggestions
  app.get<ServerRoute<'GET /api/areas'>>('/api/areas', async (req, reply) => {
    const profile = getProfile(req.query.profile ?? '');
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    return areaPlaces(profile.location.searchWhere, profile.location.radiusKm, homeCoords(profile));
  });

  app.put<ServerRoute<'PUT /api/profiles/:id'>>('/api/profiles/:id', async (req, reply) => {
    const before = getProfile(req.params.id);
    if (!before) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const profile = validateProfile(req.body, before.id);
    if (typeof profile === 'string') return reply.code(400).send({ error: profile });
    // CVs come in by upload only: a path named here could be another person's file
    profile.cvFiles = profile.cvFiles.filter((file) => before.cvFiles.includes(file));
    // A new search town (Profilo → Dove): accepted as a zone, and the area's name follows. The search below starts
    // there, and its districts and nearby towns are looked up when Profilo asks for them (GET /api/areas)
    moveTown(before.location, profile.location);
    // The client's lat and lon are ignored: kept for the same address, else looked up again (coordinates typed as the
    // address are the point)
    const homeWarning = await locateHome(profile, before);
    saveProfile(profile);
    const homeKey = (p: Profile) => JSON.stringify(p.home ?? null);
    if (homeKey(before) !== homeKey(profile)) void recomputeDistances(profile);

    // Alerts switched on: remember when, so only jobs found from now on are sent
    if (profile.notify.telegram && (!before.notify.telegram || !getSetting(notifyKey(profile.id)))) {
      setSetting(notifyKey(profile.id), new Date().toISOString());
    }
    // A daily summary chosen now wasn't missed yesterday (sendDigest would send that one at once)
    const today = localDay(new Date());
    if (profile.notify.digestHour !== undefined && before.notify.digestHour === undefined && getSetting(digestKey(profile.id)) !== today) {
      setSetting(digestKey(profile.id), dayPlus(today, -1));
    }
    // Re-run the rule filters on every job with the new settings
    refilterMatches(profile);
    // What the ratings taught switched off (the scores lose it) or on again (the inbox follows it)
    relearnChanged(before, profile);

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

  // The home's exact point, placed by the person: it replaces the lookup's, and the distances follow. It goes from the
  // browser to this computer only; nothing is looked up, nor a new address that comes with it.
  app.put<ServerRoute<'PUT /api/profiles/:id/home-point'>>('/api/profiles/:id/home-point', async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const { lat, lon, address } = req.body ?? {};
    if (address !== undefined && (typeof address !== 'string' || address.length > PROFILE_LIMITS.homeAddress)) {
      return reply.code(400).send({ error: `Indirizzo di casa: al massimo ${PROFILE_LIMITS.homeAddress} caratteri` });
    }
    const at = typeof lat === 'number' && typeof lon === 'number' ? checkCoords(lat, lon) : 'Coordinate mancanti';
    if (typeof at === 'string') return reply.code(400).send({ error: at });
    const movedMeters = pinHome(profile, at, address?.trim() || undefined);
    saveProfile(profile);
    log(`[geo] home point placed by hand for a profile (moved ${movedMeters ?? '-'} m)`);
    void recomputeDistances(profile);
    broadcast('jobs', {});
    return { profile, movedMeters };
  });

  // «Cosa l'AI ha imparato dai tuoi voti»: what the AI learned from the ratings, corrected or forgotten by the user. The
  // scores in «Da vedere» and «Salvati» follow a change in the background (taste.ts)
  app.get<ServerRoute<'GET /api/profiles/:id/taste'>>('/api/profiles/:id/taste', async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    return tasteView(profile.id);
  });

  // «Il tuo CV» (#264): the CV as fields, saved apart from the profile's «Salva»
  app.get<ServerRoute<'GET /api/profiles/:id/cv-doc'>>('/api/profiles/:id/cv-doc', async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    return { doc: cvDocOf(profile.id) };
  });

  app.put<ServerRoute<'PUT /api/profiles/:id/cv-doc'>>('/api/profiles/:id/cv-doc', async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const sent = cleanCv(req.body);
    // The whole of it is saved: from a page opened before another one saved, what was added there would be lost
    if (sent.updatedAt !== (cvDocOf(profile.id)?.updatedAt ?? '')) {
      return reply.code(409).send({ error: 'Il CV è cambiato in un\'altra finestra o su un altro dispositivo. Copia quello che hai scritto qui, ricarica la pagina e riprova.' });
    }
    const doc = { ...sent, updatedAt: new Date().toISOString() };
    saveCvDoc(profile.id, doc);
    // (saved, also when an uploaded one can't be opened)
    return { doc, read: !(await uploadedCvText(profile).catch(() => 'not read')) };
  });

  // «Compila dal CV» / «Riprendi i testi dal CV originale»: the profile's AI reads the uploaded CV into the fields
  app.post<ServerRoute<'POST /api/profiles/:id/cv-doc/from-cv'>>('/api/profiles/:id/cv-doc/from-cv', async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    if (!profile.cvFiles.length) return reply.code(400).send({ error: 'Carica prima un CV (PDF), qui sopra.' });
    if (!(await aiReadyFor(profile.id))) return reply.code(503).send({ error: aiNotReady(profile.id, req.person?.role !== 'member') });
    try {
      return { doc: await withProfileLlm(profile.id, { priority: 'user' }, () => cvDocFromCv(profile, cvDocOf(profile.id))) };
    } catch (err) {
      return reply.code(502).send(failure("Non sono riuscito a leggere il CV nei campi: l'AI non ha risposto come doveva. Riprova tra poco.", err));
    }
  });

  // «Suggerisci dal CV»: what the CVs say the person has, for them to tick in «Cosa hai» (never ticked by itself). The
  // same fixed rules that read the postings, no AI; availability (shifts, weekends) is the person's call, not the CV's
  app.get<ServerRoute<'GET /api/profiles/:id/has-from-cv'>>('/api/profiles/:id/has-from-cv', async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const found = requirementsOf(await cvText(profile), true).map((a) => a.id);
    return { found: found.filter((id) => requirementInfo(id).group !== 'disponibilita') };
  });

  app.put<ServerRoute<'PUT /api/profiles/:id/taste'>>('/api/profiles/:id/taste', async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const summary = tasteInput(req.body);
    if (typeof summary === 'string') return reply.code(400).send({ error: summary });
    saveTasteByUser(profile.id, summary);
    broadcast('taste', { profileId: profile.id });
    return tasteView(profile.id);
  });

  app.delete<ServerRoute<'DELETE /api/profiles/:id/taste'>>('/api/profiles/:id/taste', async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    if (resetTasteByUser(profile.id)) broadcast('jobs', {});
    broadcast('taste', { profileId: profile.id });
    return tasteView(profile.id);
  });

  app.post<ServerRoute<'POST /api/profiles/:id/rescore'>>('/api/profiles/:id/rescore', async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const count = resetMatches(profile.id);
    restartRound();
    wakeScorer();
    broadcast('jobs', {});
    return { count };
  });

  // A posting added by hand: pasted text and/or a link (read once to check and complete it). A profile with no AI at
  // all (#229): from a link only, with its page's data; one whose AI is only down waits for it (503)
  app.post<ServerRoute<'POST /api/profiles/:id/jobs'>>('/api/profiles/:id/jobs', { bodyLimit: 256 * 1024 }, async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const noAi = withoutAi([profile.id], await aiSetup()).length > 0;
    if (!noAi && !(await aiReadyFor(profile.id))) return reply.code(503).send({ error: aiNotReady(profile.id, req.person?.role !== 'member') });
    try {
      // Someone is waiting: the AI, when there is one, reads it before the scorer's queue
      const result = noAi
        ? await addManualJob(profile, req.body, false)
        : await withProfileLlm(profile.id, { priority: 'user' }, () => addManualJob(profile, req.body));
      return typeof result === 'string' ? reply.code(400).send({ error: result }) : result;
    } catch (err) {
      return reply.code(502).send(failure("Non sono riuscito ad aggiungere l'annuncio: riprova tra poco.", err));
    }
  });
}
