import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ServerRoute } from '../../../../shared/api.ts';
import { listNotifications, readNotifications, visibleProfileIds, type Audience } from '../db.ts';
import { broadcast } from '../events.ts';

/** Whose rows: the signed-in person's profiles, and the rows of none for an admin; everyone's without sign-in */
const audience = (req: FastifyRequest): Audience =>
  req.person ? { profiles: [...visibleProfileIds(req.person)], manage: req.person.role === 'admin' } : { profiles: null, manage: true };

/** The bell in the header (#262; notifications.ts writes the rows) */
export function notificationRoutes(app: FastifyInstance): void {
  app.get<ServerRoute<'GET /api/notifications'>>('/api/notifications', async (req) => listNotifications(audience(req)));
  app.post<ServerRoute<'POST /api/notifications/read'>>('/api/notifications/read', async (req, reply) => {
    const ids = (req.body as { ids?: unknown } | undefined)?.ids;
    if (ids !== undefined && (!Array.isArray(ids) || ids.length > 200 || !ids.every((id) => Number.isSafeInteger(id) && id > 0))) {
      return reply.code(400).send({ error: 'Notifiche non valide' });
    }
    const who = audience(req);
    // The same person's other pages and devices see it read too
    if (readNotifications(who, ids as number[] | undefined) > 0) broadcast('notifications', {});
    return listNotifications(who);
  });
}
