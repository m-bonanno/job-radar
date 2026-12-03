import type { FastifyInstance } from 'fastify';
import type { ServerRoute } from '../../../../shared/api.ts';
import { braveUsage } from '../about.ts';
import { companyRefreshPlan, startCompanyRefresh } from '../companyRefresh.ts';
import { broadcast } from '../events.ts';
import { cancelDownload, modelsState, removeModel, selectModel, startDownload } from '../models.ts';
import { pushActivity, reschedule, sources, triggerPoll, wakeScorer } from '../pipeline.ts';
import { appSettings, updateSettings } from '../settings.ts';
import { adzunaMinMinutes } from '../sources/adzuna.ts';

/** The settings for the UI, with the shortest Adzuna interval its free limit allows */
const settingsView = () => appSettings(Math.ceil(adzunaMinMinutes() / 60), braveUsage());

/** Impostazioni: keys and switches, the company refresh on Brave, the AI models */
export function settingsRoutes(app: FastifyInstance): void {
  // Keys and switches set from the UI (never sent back: only whether they are set)
  app.get<ServerRoute<'GET /api/settings'>>('/api/settings', async () => settingsView());
  app.put<ServerRoute<'PUT /api/settings'>>('/api/settings', async (req, reply) => {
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
  app.get<ServerRoute<'GET /api/companies/refresh'>>('/api/companies/refresh', async () => companyRefreshPlan());
  app.post<ServerRoute<'POST /api/companies/refresh'>>('/api/companies/refresh', async (req, reply) => {
    const scope = req.body?.scope;
    if (scope !== 'saved' && scope !== 'good' && scope !== 'all') return reply.code(400).send({ error: 'Scelta non valida' });
    const started = await startCompanyRefresh(scope, { onProgress: pushActivity, onRequeued: wakeScorer });
    if (typeof started === 'string') return reply.code(409).send({ error: started });
    return { started };
  });

  // AI models: catalog, download (in the background, progress in GET), choice, removal
  app.get<ServerRoute<'GET /api/models'>>('/api/models', async () => modelsState());
  app.post<ServerRoute<'POST /api/models/download'>>('/api/models/download', async (req, reply) => {
    const error = startDownload(req.body?.id);
    return error ? reply.code(400).send({ error }) : modelsState();
  });
  app.post<ServerRoute<'POST /api/models/cancel'>>('/api/models/cancel', async () => {
    cancelDownload();
    return modelsState();
  });
  app.post<ServerRoute<'POST /api/models/select'>>('/api/models/select', async (req, reply) => {
    const error = selectModel(req.body?.id);
    if (error) return reply.code(400).send({ error });
    wakeScorer();
    return modelsState();
  });
  app.post<ServerRoute<'POST /api/models/remove'>>('/api/models/remove', async (req, reply) => {
    const error = removeModel(req.body?.id);
    return error ? reply.code(400).send({ error }) : modelsState();
  });
}
