import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ServerRoute } from '../../../../shared/api.ts';
import type { Person } from '../../../../shared/types.ts';
import { braveUsage } from '../about.ts';
import { companyRefreshPlan, startCompanyRefresh } from '../companyRefresh.ts';
import { broadcast } from '../events.ts';
import { cancelDownload, modelsState, OLLAMA_DOWN, removeModel, selectModel, startDownload, turnAiOff, useOwnAi } from '../models.ts';
import { pushActivity, reschedule, sources, triggerPoll, wakeScorer } from '../pipeline.ts';
import { listProfiles } from '../profiles.ts';
import { appSettings, settingsError, telegramChatId, tokenToCheck, updateSettings } from '../settings.ts';
import { adzunaMinMinutes } from '../sources/adzuna.ts';
import { askBot } from '../telegram.ts';
import { visibleProfiles } from '../tenancy.ts';

/**
 * The settings for the UI, with the shortest Adzuna interval its free limit allows, and whether a profile `person`
 * sees still has nowhere for its alerts (no chat of its own and no channel): then Telegram offers to link a chat
 */
function settingsView(person: Person | undefined) {
  const toLink = !telegramChatId() && visibleProfiles(person, listProfiles()).some((p) => !p.notify.chatId);
  return appSettings(Math.ceil(adzunaMinMinutes() / 60), braveUsage(), toLink);
}

/** Impostazioni: keys and switches, the company refresh on Brave, the AI models */
export function settingsRoutes(app: FastifyInstance): void {
  // Keys and switches set from the UI (never sent back: only whether they are set)
  app.get<ServerRoute<'GET /api/settings'>>('/api/settings', async (req) => settingsView(req.person));
  app.put<ServerRoute<'PUT /api/settings'>>('/api/settings', async (req, reply) => {
    const invalid = settingsError(req.body);
    if (invalid) return reply.code(400).send({ error: invalid });
    // A new bot token is asked of Telegram first (#248): one it turns down isn't saved; when Telegram doesn't answer it
    // is saved, and the line in Impostazioni waits for the next check (every 15 minutes, health.ts)
    const token = tokenToCheck(req.body);
    if (token) {
      const bot = await askBot(token);
      if (!bot.ok && bot.refused) {
        return reply.code(400).send({
          error: 'Telegram non riconosce questo token: copialo di nuovo da @BotFather, intero.', detail: bot.detail,
        });
      }
    }
    const before = new Map(sources.map((s) => [s.id, s.enabled()]));
    const error = updateSettings(req.body);
    if (error) return reply.code(400).send({ error });
    // A source just switched on (new key, LinkedIn enabled): search now instead of within the hour
    for (const s of sources) if (s.enabled() && !before.get(s.id)) triggerPoll(s);
    // Adzuna's interval changed: its next search follows the new one (shorter or longer)
    if (req.body && typeof req.body === 'object' && 'adzunaEveryHours' in req.body) reschedule('adzuna');
    broadcast('status', {});
    pushActivity();
    return settingsView(req.person);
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

  // AI models: catalog, download (in the background, progress in GET), choice, removal. With Ollama off, GET says so
  // (`off`) and the actions answer 503.
  const models = async (reply: FastifyReply, error?: string) => {
    if (error) return reply.code(error === OLLAMA_DOWN ? 503 : 400).send({ error });
    return modelsState();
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
  app.post<ServerRoute<'POST /api/models/own'>>('/api/models/own', async (_req, reply) => models(reply, await useOwnAi()));
  app.post<ServerRoute<'POST /api/models/off'>>('/api/models/off', async (_req, reply) => {
    turnAiOff();
    return models(reply);
  });
}
