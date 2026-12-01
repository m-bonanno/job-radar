import { timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import Fastify from 'fastify';
import { RESEND_MAX, RESEND_SPACING_S, TRUST_MIN } from '../../../shared/rules.ts';
import type { Status } from '../../../shared/types.ts';
import fastifyStatic from '@fastify/static';
import { config, VERSION } from './config.ts';
import {
  getMatch, getSetting, listMatches, markNotified, matchesForRefilter, pendingCount, requeueMatch, resetMatches,
  saveFilter, setSetting, setUserState, sourceStatuses,
} from './db.ts';
import { addClient, broadcast } from './events.ts';
import { filterJob } from './filters.ts';
import {
  isRunning, notifyKey, pollSource, runScorer, scorerState, sources, startPolling, wakeScorer,
} from './pipeline.ts';
import { getProfile, listProfiles, saveProfile } from './profiles.ts';
import { llmHealthy } from './scorer.ts';
import { jobMessage, messageExists, sendTelegram, telegramConfigured } from './telegram.ts';
import type { Profile, UserState } from './types.ts';

const app = Fastify({ logger: false });

// ---- access from other devices ---------------------------------------------
// This machine gets in freely; any other device on the network needs the password
// (HTTP Basic auth, the browser shows its own login box).

const isLoopback = (ip: string) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
const listensOnNetwork = !isLoopback(config.host) && config.host !== 'localhost';
if (listensOnNetwork && !config.uiPassword) {
  console.error(`HOST=${config.host} exposes the UI on the network: set UI_PASSWORD in .env`);
  process.exit(1);
}

function passwordOk(header: string | undefined): boolean {
  if (!header?.startsWith('Basic ') || !config.uiPassword) return false;
  const decoded = Buffer.from(header.slice(6), 'base64').toString();
  const given = Buffer.from(decoded.slice(decoded.indexOf(':') + 1));
  const expected = Buffer.from(config.uiPassword);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

app.addHook('onRequest', async (req, reply) => {
  if (isLoopback(req.ip) || passwordOk(req.headers.authorization)) return;
  reply.header('WWW-Authenticate', 'Basic realm="Job Radar", charset="UTF-8"');
  return reply.code(401).send({ error: 'password richiesta' });
});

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

  // New searches (queries, search place or radius): poll the sources now instead of waiting.
  // LinkedIn keeps its own rate limit and pauses itself if needed.
  const searchKey = (p: Profile) => JSON.stringify([p.tracks.map((t) => t.queries), p.location.searchWhere, p.location.radiusKm]);
  const searchChanged = searchKey(before) !== searchKey(profile);
  if (searchChanged) for (const s of sources) void pollSource(s);

  broadcast('jobs', {});
  return { ...profile, searchStarted: searchChanged };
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

app.get('/api/status', async (): Promise<Status> => {
  const rows = new Map(sourceStatuses().map((r) => [r.source, r]));
  return {
    version: VERSION,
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

// Send jobs to the channel again (e.g. after the channel was cleaned up). The bot can't
// read the channel, so this resends the best recent jobs whether or not they were sent before.
app.post<{ Body: { profileId: string; jobId?: string; days?: number; limit?: number } }>(
  '/api/telegram/resend',
  async (req, reply) => {
    const profile = getProfile(req.body.profileId);
    if (!profile) return reply.code(404).send({ error: 'profilo non trovato' });
    if (!telegramConfigured()) return reply.code(400).send({ error: 'Telegram non configurato' });

    const days = Math.min(Math.max(req.body.days ?? 3, 1), 14);
    const limit = Math.min(Math.max(req.body.limit ?? RESEND_MAX, 1), RESEND_MAX);
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const picked = req.body.jobId
      ? [getMatch(req.body.jobId, profile.id)].filter((m) => m !== undefined)
      : listMatches(profile.id)
          .filter((m) => m.status === 'scored' && m.userState !== 'hidden' && m.firstSeenAt >= since)
          .filter((m) => (m.score ?? 0) >= profile.notify.minScore && (m.trust === null || m.trust >= TRUST_MIN))
          .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
          .slice(0, limit)
          .reverse(); // best one last, so it ends up at the bottom of the channel
    if (req.body.jobId && picked.length === 0) return reply.code(404).send({ error: 'annuncio non trovato' });

    // Skip jobs whose message is still in the channel. Jobs sent before message ids were
    // stored can't be checked and are sent again.
    const toSend: typeof picked = [];
    let alreadyThere = 0;
    for (const m of picked) {
      if (m.telegramMessageId && (await messageExists(m.telegramMessageId)) !== false) alreadyThere++;
      else toSend.push(m);
    }

    // One message every few seconds (Telegram allows ~20 per minute in a channel), in the background
    void (async () => {
      for (const m of toSend) {
        try {
          markNotified(m.jobId, profile.id, await sendTelegram(jobMessage(m, profile)));
          broadcast('match', getMatch(m.jobId, profile.id));
        } catch (err) {
          console.log('[telegram]', err instanceof Error ? err.message : err);
        }
        await new Promise((r) => setTimeout(r, RESEND_SPACING_S * 1000));
      }
    })();
    return { count: toSend.length, alreadyThere };
  },
);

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
console.log(`job-radar ${VERSION} listening on http://${config.host}:${config.port}`);

startPolling();
void runScorer();
