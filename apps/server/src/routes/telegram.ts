import type { FastifyInstance } from 'fastify';
import type { ServerRoute } from '../../../../shared/api.ts';
import { SILENCE_HINT } from '../../../../shared/rules.ts';
import { resendJobs, seenChats } from '../bot.ts';
import { getMatch } from '../db.ts';
import { getProfile, listProfiles } from '../profiles.ts';
import { arrivesText } from '../messages.ts';
import { aiSetup } from '../models.ts';
import { withoutAi } from '../scorer.ts';
import { chatOf, jobMessage, sendTelegram, telegramReady } from '../telegram.ts';
import { visibleChats, visibleProfiles } from '../tenancy.ts';
import { newLink } from '../telegramLink.ts';
import { errorText, failure, telegramPlain } from '../plainError.ts';

/** Telegram from the UI: the channels the bot is in, a private chat's link, a test message, sending jobs again */
export function telegramRoutes(app: FastifyInstance): void {
  // Channels and groups the bot was added to (to pick the channel without typing its id); private chats only for an
  // admin or their own profile's person (tenancy.ts)
  app.get<ServerRoute<'GET /api/telegram/chats'>>('/api/telegram/chats', async (req) => (
    visibleChats(req.person, seenChats(), visibleProfiles(req.person, listProfiles()))
  ));

  app.post<ServerRoute<'POST /api/telegram/test'>>('/api/telegram/test', async (req, reply) => {
    const { profileId, jobId } = req.body ?? {};
    const profile = typeof profileId === 'string' ? getProfile(profileId) : undefined;
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const match = typeof jobId === 'string' && jobId ? getMatch(jobId, profile.id) : undefined;
    try {
      const noAi = withoutAi([profile.id], await aiSetup()).length > 0;
      // Without any AI and no daily summary nothing arrives every day: the silence hint would be wrong
      const silence = noAi && profile.notify.digestHour === undefined ? '' : `\n${SILENCE_HINT}`;
      const arrives = arrivesText(profile, profile.name, noAi);
      await sendTelegram(
        match ? jobMessage(match, profile) : `👋 Job Radar collegato: ${arrives}${silence}`,
        undefined,
        chatOf(profile),
      );
      return { ok: true };
    } catch (err) {
      return reply.code(502).send(failure(telegramPlain(errorText(err)), err));
    }
  });

  // A link that makes a private chat with the bot the profile's: tapped on the phone, then «Avvia» (telegramLink.ts)
  app.post<ServerRoute<'POST /api/profiles/:id/telegram-link'>>('/api/profiles/:id/telegram-link', async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    try {
      return await newLink(profile);
    } catch (err) {
      return reply.code(502).send(failure(telegramPlain(errorText(err)), err));
    }
  });

  // Send jobs to the channel again (e.g. after the channel was cleaned up): see resendJobs
  app.post<ServerRoute<'POST /api/telegram/resend'>>(
    '/api/telegram/resend',
    async (req, reply) => {
      const { profileId, jobId, days, limit } = req.body ?? {};
      const profile = typeof profileId === 'string' ? getProfile(profileId) : undefined;
      if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
      if (!telegramReady(profile)) return reply.code(400).send({ error: 'Telegram non configurato' });
      if (jobId !== undefined && typeof jobId !== 'string') return reply.code(400).send({ error: 'Annuncio non valido.' });
      const result = await resendJobs(profile, { jobId, days, limit });
      if (result === 'busy') return reply.code(409).send({ error: 'Invio già in corso' });
      if (result === 'not-found') return reply.code(404).send({ error: 'Annuncio non trovato.' });
      return result;
    },
  );
}
