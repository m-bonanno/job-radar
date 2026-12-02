import type { FastifyInstance } from 'fastify';
import type { PollResult, Status } from '../../../../shared/types.ts';
import { addClient } from '../events.ts';
import { currentActivity, sources, triggerPoll } from '../pipeline.ts';
import { currentStatus } from '../status.ts';

/** «Stato», a search started by hand, and the live updates (Server-Sent Events) */
export function statusRoutes(app: FastifyInstance): void {
  app.get('/api/status', async (): Promise<Status> => currentStatus());

  app.post<{ Body: { source?: string } | undefined }>('/api/poll', async (req): Promise<PollResult> => {
    const targets = sources.filter((s) => s.enabled() && (!req.body?.source || s.id === req.body.source));
    const skipped = targets.map(triggerPoll).filter((s) => s !== undefined);
    return { started: targets.filter((t) => !skipped.some((s) => s.id === t.id)).map((t) => t.id), skipped };
  });

  app.get('/api/events', (req, reply) => {
    reply.hijack();
    addClient(reply.raw, { type: 'activity', data: currentActivity() });
  });
}
