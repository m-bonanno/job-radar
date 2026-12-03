import type { FastifyInstance } from 'fastify';
import type { ServerRoute } from '../../../../shared/api.ts';
import { ANTHROPIC_KEY, cloudModel } from '../../../../shared/cloudAi.ts';
import { checkClaudeKey, claude } from '../claude.ts';
import { keyHint, profileAiView } from '../cloudAi.ts';
import { clearProfileAi, profileAiRow, saveProfileAi } from '../db.ts';
import { broadcast } from '../events.ts';
import { log } from '../log.ts';
import { wakeScorer } from '../pipeline.ts';
import { getProfile } from '../profiles.ts';
import { open, seal } from '../secretBox.ts';

/**
 * «Quale AI usa» in Profilo: the AI on this computer or on the internet, with the person's own key. The key is
 * checked with the provider before it is saved, kept sealed (secretBox.ts) and never sent back: only its last
 * characters. Who sees the profile (tenancy.ts) may choose for it.
 */
export function cloudAiRoutes(app: FastifyInstance): void {
  app.get<ServerRoute<'GET /api/profiles/:id/ai'>>('/api/profiles/:id/ai', async (req, reply) => {
    if (!getProfile(req.params.id)) return reply.code(404).send({ error: 'profilo non trovato' });
    return profileAiView(req.params.id);
  });

  app.put<ServerRoute<'PUT /api/profiles/:id/ai'>>('/api/profiles/:id/ai', { bodyLimit: 4096 }, async (req, reply) => {
    const id = req.params.id;
    if (!getProfile(id)) return reply.code(404).send({ error: 'profilo non trovato' });
    const body = req.body ?? {};
    const { provider, model } = body;
    const chosen = typeof model === 'string' ? cloudModel(model) : undefined;
    if (!chosen || chosen.provider !== provider) return reply.code(400).send({ error: 'Scegli uno dei modelli della lista' });
    const typed = typeof body.key === 'string' ? body.key.trim() : '';
    if (typed && !ANTHROPIC_KEY.test(typed)) {
      return reply.code(400).send({ error: 'Non sembra una chiave Anthropic: inizia con «sk-ant-». Copiala di nuovo dalla console di Anthropic' });
    }
    // Without a new key the saved one stays (to change only the model): it must be there and readable
    const row = profileAiRow(id);
    const saved = row && row.provider === provider ? open(row.key_sealed) : undefined;
    const key = typed || saved;
    if (!key) return reply.code(400).send({ error: 'Incolla la chiave della tua API Anthropic' });
    try {
      const problem = await checkClaudeKey(claude.client(key), chosen.id);
      if (problem) return reply.code(400).send({ error: problem });
    } catch (err) {
      return reply.code(502).send({ error: `Anthropic ha risposto in modo inatteso: ${err instanceof Error ? err.message : err}` });
    }
    let sealed: string | undefined;
    try {
      sealed = typed ? seal(typed) : undefined;
    } catch (err) {
      log(`[ai] profile ${id}: ${err instanceof Error ? err.message : err}`);
      return reply.code(500).send({ error: 'Non riesco a proteggere la chiave su questo computer: guarda i log di Job Radar' });
    }
    saveProfileAi(id, provider, chosen.id, typed && sealed ? { sealed, hint: keyHint(typed) } : undefined);
    log(`[ai] profile ${id} uses ${chosen.id}${typed ? ' with a new key' : ''}`);
    // Its postings that waited for a working AI can go now
    wakeScorer();
    broadcast('status', {});
    return profileAiView(id);
  });

  app.delete<ServerRoute<'DELETE /api/profiles/:id/ai'>>('/api/profiles/:id/ai', async (req, reply) => {
    const id = req.params.id;
    if (!getProfile(id)) return reply.code(404).send({ error: 'profilo non trovato' });
    if (profileAiRow(id)) {
      clearProfileAi(id);
      log(`[ai] profile ${id} is back on the AI of this computer, its key deleted`);
      wakeScorer();
      broadcast('status', {});
    }
    return profileAiView(id);
  });
}
