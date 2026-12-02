import type { FastifyInstance } from 'fastify';
import { SILENCE_HINT } from '../../../../shared/rules.ts';
import { resendJobs, seenChats } from '../bot.ts';
import { getMatch } from '../db.ts';
import { getProfile } from '../profiles.ts';
import { chatOf, jobMessage, sendTelegram, telegramReady } from '../telegram.ts';

/** Telegram from the UI: the channels the bot is in, a test message, sending jobs again */
export function telegramRoutes(app: FastifyInstance): void {
  // Channels and groups the bot was added to (to pick the channel without typing its id)
  app.get('/api/telegram/chats', async () => seenChats());

  app.post<{ Body: { profileId: string; jobId?: string } }>('/api/telegram/test', async (req, reply) => {
    const profile = getProfile(req.body?.profileId);
    if (!profile) return reply.code(404).send({ error: 'profilo non trovato' });
    const match = req.body.jobId ? getMatch(req.body.jobId, profile.id) : undefined;
    try {
      await sendTelegram(
        match
          ? jobMessage(match, profile)
          : `👋 Job Radar collegato. Qui arriveranno i nuovi annunci adatti a ${profile.name} (punteggio ≥ ${profile.notify.minScore}).\n${SILENCE_HINT}`,
        undefined,
        chatOf(profile),
      );
      return { ok: true };
    } catch (err) {
      return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Send jobs to the channel again (e.g. after the channel was cleaned up): see resendJobs
  app.post<{ Body: { profileId: string; jobId?: string; days?: number; limit?: number } }>(
    '/api/telegram/resend',
    async (req, reply) => {
      const profile = getProfile(req.body?.profileId);
      if (!profile) return reply.code(404).send({ error: 'profilo non trovato' });
      if (!telegramReady(profile)) return reply.code(400).send({ error: 'Telegram non configurato' });
      const result = await resendJobs(profile, req.body);
      if (result === 'busy') return reply.code(409).send({ error: 'Invio già in corso' });
      if (result === 'not-found') return reply.code(404).send({ error: 'annuncio non trovato' });
      return result;
    },
  );
}
