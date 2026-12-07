import type { FastifyInstance } from 'fastify';
import type { ServerRoute } from '../../../../shared/api.ts';
import { fromThisComputer } from '../access.ts';
import { sessionKey } from '../auth.ts';
import { addClient } from '../events.ts';
import { closePlaceReport, placeReportExists } from '../db.ts';
import { askAutostart, askOpen, askQuit, setHousehold, setPhoneAccess } from '../desktop.ts';
import { currentActivity, sources, triggerPoll } from '../pipeline.ts';
import { aiSetup } from '../models.ts';
import { placeCheck } from '../placeReports.ts';
import { listProfiles } from '../profiles.ts';
import { withoutAi } from '../scorer.ts';
import { currentStatus } from '../status.ts';
import { canSee, memberStatus, sessionAudience } from '../tenancy.ts';
import { checkNow, startInstall, updateStatus } from '../updates.ts';

/** «Stato», a search started by hand, the distances and their reports, and the live updates (Server-Sent Events) */
export function statusRoutes(app: FastifyInstance): void {
  // A member of the household (AUTH_MODE=household) gets what the page needs, not Stato's technical parts
  app.get<ServerRoute<'GET /api/status'>>('/api/status', async (req) => {
    const status = await currentStatus();
    const person = req.person;
    if (!person) return status;
    // Signed in, each person learns which of their own profiles have no AI
    const own = { ...status, llm: { ...status.llm, noAi: status.llm.noAi.filter((id) => canSee(person, id)) } };
    return person.role !== 'admin' ? memberStatus(own) : own;
  });

  // «Controlla adesso» (#261): GitHub asked now, at most once a minute; the answer is the section's state
  app.post<ServerRoute<'POST /api/update/check'>>('/api/update/check', async (_req, reply) => {
    const error = await checkNow();
    return error ? reply.code(409).send({ error }) : updateStatus();
  });

  // «Aggiorna ora» (the desktop app): asked of the app's shell; how it goes comes as the `update` event
  app.post<ServerRoute<'POST /api/update/install'>>('/api/update/install', async (_req, reply) => {
    const error = startInstall();
    return error ? reply.code(409).send({ error }) : updateStatus();
  });

  // The desktop app's settings (#163, desktop.ts): asked of its shell, which answers on the server's input; the new
  // state reaches the pages as the `status` event
  app.put<ServerRoute<'PUT /api/desktop'>>('/api/desktop', async (req, reply) => {
    if (typeof req.body?.startsWithComputer !== 'boolean') return reply.code(400).send({ error: 'Richiesta non valida.' });
    const error = askAutostart(req.body.startsWithComputer);
    return error ? reply.code(409).send({ error }) : { ok: true as const };
  });

  // Only from the computer it runs on: from a phone nobody could start it again
  app.post<ServerRoute<'POST /api/desktop/quit'>>('/api/desktop/quit', async (req, reply) => {
    if (!fromThisComputer(req)) return reply.code(403).send({ error: 'Job Radar si spegne solo dal computer su cui gira.' });
    const error = askQuit();
    return error ? reply.code(409).send({ error }) : { ok: true as const };
  });

  // From the computer it runs on only: a phone that closed it would lock itself out, and the password is chosen there
  app.put<ServerRoute<'PUT /api/desktop/phone'>>('/api/desktop/phone', async (req, reply) => {
    const { on, password } = req.body ?? {};
    const valid = typeof on === 'boolean' && (password === undefined || (typeof password === 'string' && password.length <= 200));
    if (!valid) return reply.code(400).send({ error: 'Richiesta non valida.' });
    if (!fromThisComputer(req)) return reply.code(403).send({ error: "L'accesso dal telefono si cambia solo dal computer di Job Radar." });
    const failed = setPhoneAccess(on, password === '' ? undefined : password);
    return failed ? reply.code(failed.status).send({ error: failed.error }) : { restarting: true as const };
  });

  // From the computer it runs on only, as «Dal telefono»: who signs in is decided where Job Radar runs
  app.put<ServerRoute<'PUT /api/desktop/household'>>('/api/desktop/household', async (req, reply) => {
    const on = req.body?.on;
    if (typeof on !== 'boolean') return reply.code(400).send({ error: 'Richiesta non valida.' });
    if (!fromThisComputer(req)) return reply.code(403).send({ error: '«Più persone in casa» si cambia solo dal computer di Job Radar.' });
    const failed = setHousehold(on);
    return failed ? reply.code(failed.status).send({ error: failed.error }) : { restarting: true as const };
  });

  // A folder shown on the computer the app runs on: from a phone it would open there, unseen
  app.post<ServerRoute<'POST /api/desktop/open'>>('/api/desktop/open', async (req, reply) => {
    const folder = req.body?.folder;
    if (folder !== 'data' && folder !== 'backups') return reply.code(400).send({ error: 'Richiesta non valida.' });
    if (!fromThisComputer(req)) return reply.code(403).send({ error: 'La cartella si apre solo sul computer di Job Radar.' });
    const error = askOpen(folder);
    return error ? reply.code(409).send({ error }) : { ok: true as const };
  });

  app.post<ServerRoute<'POST /api/poll'>>('/api/poll', async (req) => {
    const targets = sources.filter((s) => s.enabled() && (!req.body?.source || s.id === req.body.source));
    const skipped = targets.map(triggerPoll).filter((s) => s !== undefined);
    return { started: targets.filter((t) => !skipped.some((s) => s.id === t.id)).map((t) => t.id), skipped };
  });

  // How the distances stand, and the «Posizione sbagliata?» reports (admins only, access.ts): of every profile, because
  // a report is addressed to whoever manages Job Radar (the form says so) and the numbers name no posting or place
  app.get<ServerRoute<'GET /api/place-reports'>>('/api/place-reports', async () => {
    const profiles = listProfiles();
    return placeCheck(profiles, new Set(withoutAi(profiles.map((p) => p.id), await aiSetup())));
  });

  app.put<ServerRoute<'PUT /api/place-reports/:id'>>('/api/place-reports/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || !placeReportExists(id)) return reply.code(404).send({ error: 'Segnalazione non trovata.' });
    if (req.body?.closed !== true) return reply.code(400).send({ error: 'Richiesta non valida.' });
    closePlaceReport(id);
    return { ok: true as const };
  });

  // The live updates (Server-Sent Events, events.ts): the events and their data are ServerEvents in shared/api.ts
  app.get('/api/events', (req, reply) => {
    reply.hijack();
    // Signed in: only the events about the person's own profiles, while the session lasts (tenancy.ts)
    const key = req.person && sessionKey(req);
    addClient(reply.raw, { type: 'activity', data: currentActivity() }, key ? sessionAudience(key) : undefined);
  });
}
