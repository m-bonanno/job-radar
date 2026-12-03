import type { FastifyInstance } from 'fastify';
import type { ServerRoute } from '../../../../shared/api.ts';
import { sessionKey } from '../auth.ts';
import { addClient } from '../events.ts';
import { currentActivity, sources, triggerPoll } from '../pipeline.ts';
import { currentStatus } from '../status.ts';
import { memberStatus, sessionAudience } from '../tenancy.ts';

/** «Stato», a search started by hand, and the live updates (Server-Sent Events) */
export function statusRoutes(app: FastifyInstance): void {
  // A member of the household (AUTH_MODE=household) gets what the page needs, not Stato's technical parts
  app.get<ServerRoute<'GET /api/status'>>('/api/status', async (req) => {
    const status = await currentStatus();
    return req.person && req.person.role !== 'admin' ? memberStatus(status) : status;
  });

  app.post<ServerRoute<'POST /api/poll'>>('/api/poll', async (req) => {
    const targets = sources.filter((s) => s.enabled() && (!req.body?.source || s.id === req.body.source));
    const skipped = targets.map(triggerPoll).filter((s) => s !== undefined);
    return { started: targets.filter((t) => !skipped.some((s) => s.id === t.id)).map((t) => t.id), skipped };
  });

  // The live updates (Server-Sent Events, events.ts): the events and their data are ServerEvents in shared/api.ts
  app.get('/api/events', (req, reply) => {
    reply.hijack();
    // Signed in: only the events about the person's own profiles, while the session lasts (tenancy.ts)
    const key = req.person && sessionKey(req);
    addClient(reply.raw, { type: 'activity', data: currentActivity() }, key ? sessionAudience(key) : undefined);
  });
}
