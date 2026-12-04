import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ServerRoute } from '../../../../shared/api.ts';
import { braveUsage } from '../about.ts';
import { companyRefreshPlan, startCompanyRefresh } from '../companyRefresh.ts';
import { broadcast } from '../events.ts';
import { cancelDownload, modelsState, OLLAMA_DOWN, OllamaDownError, removeModel, selectModel, startDownload } from '../models.ts';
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

  // AI models: catalog, download (in the background, progress in GET), choice, removal. With Ollama off, 503.
  const models = async (reply: FastifyReply, error?: string) => {
    if (error) return reply.code(error === OLLAMA_DOWN ? 503 : 400).send({ error });
    try {
      return await modelsState();
    } catch (err) {
      if (err instanceof OllamaDownError) return reply.code(503).send({ error: err.message });
      throw err;
    }
  };
  app.get<ServerRoute<'GET /api/models'>>('/api/models', async (_req, reply) => models(reply));
  app.post<ServerRoute<'POST /api/models/download'>>('/api/models/download', async (req, reply) =>
    models(reply, await startDownload(req.body?.id)));
  app.post<ServerRoute<'POST /api/models/cancel'>>('/api/models/cancel', async (_req, reply) => {
    cancelDownload();
    return models(reply);
  });
  app.post<ServerRoute<'POST /api/models/select'>>('/api/models/select', async (req, reply) => {
    const error = await selectModel(req.body?.id);
    if (!error) wakeScorer();
    return models(reply, error);
  });
  app.post<ServerRoute<'POST /api/models/remove'>>('/api/models/remove', async (req, reply) =>
    models(reply, await removeModel(req.body?.id)));
}
