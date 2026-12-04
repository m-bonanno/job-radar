import type { FastifyInstance } from 'fastify';
import type { ServerRoute } from '../../../../shared/api.ts';
import { pushActivity } from '../pipeline.ts';
import { chooseFeeds, nearFeeds, refreshFeeds, stopFeeds, transitFeedsState } from '../transit/feedImport.ts';

/** Impostazioni → «Autobus» (admins only): the bus timetables of the Mobility Database (transit/feedImport.ts) */
export function transitRoutes(app: FastifyInstance): void {
  app.get<ServerRoute<'GET /api/transit/feeds'>>('/api/transit/feeds', async () => transitFeedsState());
  app.get<ServerRoute<'GET /api/transit/catalog'>>('/api/transit/catalog', async (_req, reply) => {
    const feeds = await nearFeeds();
    if (typeof feeds === 'string') return reply.code(409).send({ error: feeds });
    return { feeds };
  });
  app.put<ServerRoute<'PUT /api/transit/feeds'>>('/api/transit/feeds', async (req, reply) => {
    const error = chooseFeeds(req.body?.ids);
    if (error) return reply.code(409).send({ error });
    pushActivity();
    return transitFeedsState();
  });
  app.post<ServerRoute<'POST /api/transit/feeds/refresh'>>('/api/transit/feeds/refresh', async (_req, reply) => {
    const error = refreshFeeds();
    if (error) return reply.code(409).send({ error });
    pushActivity();
    return transitFeedsState();
  });
  app.delete<ServerRoute<'DELETE /api/transit/feeds'>>('/api/transit/feeds', async (_req, reply) => {
    const error = stopFeeds();
    if (error) return reply.code(409).send({ error });
    return transitFeedsState();
  });
}
