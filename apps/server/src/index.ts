import { existsSync } from 'node:fs';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { config } from './config.ts';
import {
  getMatch, getSetting, listMatches, matchesForRefilter, pendingCount, requeueMatch, resetMatches,
  saveFilter, setSetting, setUserState, sourceStatuses,
} from './db.ts';
import { addClient, broadcast } from './events.ts';
import { filterJob } from './filters.ts';
import {
  isRunning, notifyKey, pollSource, runScorer, scorerState, sources, startPolling, wakeScorer,
} from './pipeline.ts';
import { getProfile, listProfiles, saveProfile } from './profiles.ts';
import { llmHealthy } from './scorer.ts';
import { jobMessage, sendTelegram, telegramConfigured } from './telegram.ts';
import type { Profile, UserState } from './types.ts';

const app = Fastify({ logger: false });

// ---- API -------------------------------------------------------------------

app.get('/api/profiles', async () => listProfiles());

app.put<{ Params: { id: string }; Body: Profile }>('/api/profiles/:id', async (req, reply) => {
  const before = getProfile(req.params.id);
  if (!before) return reply.code(404).send({ error: 'profilo non trovato' });
  const profile = { ...req.body, id: before.id };
  saveProfile(profile);

  // Alerts switched on: remember when, so only jobs found from now on are sent
  if (profile.notify.telegram && (!before.notify.telegram || !getSetting(notifyKey(profile.id)))) {
    setSetting(notifyKey(profile.id), new Date().toISOString());
  }
  // Re-run the rule filters on every job with the new settings: newly rejected jobs
  // move to "filtered", jobs that now pass go back to the LLM queue
  let requeued = 0;
  for (const job of matchesForRefilter(profile.id)) {
    const reason = filterJob(job, profile);
    if (reason) saveFilter(job.id, profile.id, reason);
    else if (job.status === 'filtered') {
      requeueMatch(job.id, profile.id);
      requeued++;
    }
  }
  if (requeued) wakeScorer();
  broadcast('jobs', {});
  return profile;
});

app.post<{ Params: { id: string } }>('/api/profiles/:id/rescore', async (req, reply) => {
  const profile = getProfile(req.params.id);
  if (!profile) return reply.code(404).send({ error: 'profilo non trovato' });
  const count = resetMatches(profile.id);
  wakeScorer();
  broadcast('jobs', {});
  return { count };
});

app.get<{ Querystring: { profile?: string } }>('/api/matches', async (req) => {
  const profileId = req.query.profile ?? listProfiles()[0]?.id;
  return profileId ? listMatches(profileId) : [];
});

app.patch<{ Params: { jobId: string; profileId: string }; Body: { userState: UserState } }>(
  '/api/matches/:profileId/:jobId',
  async (req, reply) => {
    const { jobId, profileId } = req.params;
    if (!['new', 'saved', 'applied', 'hidden'].includes(req.body.userState)) {
      return reply.code(400).send({ error: 'stato non valido' });
    }
    if (!setUserState(jobId, profileId, req.body.userState)) return reply.code(404).send({ error: 'non trovato' });
    const match = getMatch(jobId, profileId);
    broadcast('match', match);
    return match;
  },
);

app.get('/api/status', async () => {
  const rows = new Map(sourceStatuses().map((r) => [r.source as string, r]));
  return {
    llm: { healthy: await llmHealthy(), state: scorerState },
    pending: pendingCount(),
    telegram: { configured: telegramConfigured() },
    sources: sources.map((s) => ({
      id: s.id,
      label: s.label,
      enabled: s.enabled(),
      running: isRunning(s.id),
      pollMinutes: s.pollMinutes(),
      lastRunAt: rows.get(s.id)?.last_run_at ?? null,
      lastOkAt: rows.get(s.id)?.last_ok_at ?? null,
      lastError: rows.get(s.id)?.last_error ?? null,
      lastFound: rows.get(s.id)?.last_found ?? null,
      lastNew: rows.get(s.id)?.last_new ?? null,
    })),
  };
});

app.post<{ Body: { source?: string } }>('/api/poll', async (req) => {
  const targets = sources.filter((s) => !req.body?.source || s.id === req.body.source);
  for (const s of targets) void pollSource(s);
  return { started: targets.filter((s) => s.enabled()).map((s) => s.id) };
});

app.post<{ Body: { profileId: string; jobId?: string } }>('/api/telegram/test', async (req, reply) => {
  const profile = getProfile(req.body.profileId);
  if (!profile) return reply.code(404).send({ error: 'profilo non trovato' });
  const match = req.body.jobId ? getMatch(req.body.jobId, profile.id) : undefined;
  try {
    await sendTelegram(
      match
        ? jobMessage(match, profile)
        : `👋 Job Radar collegato. Qui arriveranno i nuovi annunci adatti a ${profile.name} (punteggio ≥ ${profile.notify.minScore}).`,
    );
    return { ok: true };
  } catch (err) {
    return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/events', (req, reply) => {
  reply.hijack();
  addClient(reply.raw);
});

// ---- web UI (production build) ---------------------------------------------

if (existsSync(config.webDist)) {
  await app.register(fastifyStatic, { root: config.webDist });
  app.setNotFoundHandler((req, reply) =>
    req.url.startsWith('/api/') ? reply.code(404).send({ error: 'not found' }) : reply.sendFile('index.html'),
  );
}

await app.listen({ host: config.host, port: config.port });
console.log(`job-radar listening on http://${config.host}:${config.port}`);

startPolling();
void runScorer();
