import type { FastifyInstance } from 'fastify';
import type { ServerRoute } from '../../../../shared/api.ts';
import { addClient } from '../events.ts';
import { currentActivity, sources, triggerPoll } from '../pipeline.ts';
import { currentStatus } from '../status.ts';

/** «Stato», a search started by hand, and the live updates (Server-Sent Events) */
export function statusRoutes(app: FastifyInstance): void {
  app.get<ServerRoute<'GET /api/status'>>('/api/status', async () => currentStatus());

  app.post<ServerRoute<'POST /api/poll'>>('/api/poll', async (req) => {
    const targets = sources.filter((s) => s.enabled() && (!req.body?.source || s.id === req.body.source));
    const skipped = targets.map(triggerPoll).filter((s) => s !== undefined);
    return { started: targets.filter((t) => !skipped.some((s) => s.id === t.id)).map((t) => t.id), skipped };
  });

  // The live updates (Server-Sent Events, events.ts): the events and their data are ServerEvents in shared/api.ts
  app.get('/api/events', (req, reply) => {
    reply.hijack();
    addClient(reply.raw, { type: 'activity', data: currentActivity() });
  });
}
