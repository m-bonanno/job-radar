import type { FastifyInstance } from 'fastify';
import type { ServerRoute } from '../../../../shared/api.ts';
import { CLOUD_PROVIDERS, cloudModel, defaultModelOf, MAX_MONTHLY_LIMIT, monthlyLimit, PROVIDER, type CloudProvider } from '../../../../shared/cloudAi.ts';
import { checkClaudeKey, claude } from '../claude.ts';
import { checkDeepSeekKey } from '../deepseek.ts';
import { householdAiView, householdKeyFor, keyHint, profileAiView, readHouseholdBalance, readProfileBalance } from '../cloudAi.ts';
import {
  clearHouseholdAi, clearProfileAi, householdAiRow, householdKeyUsers, householdGranted, ownerOf, profileAiRow, saveHouseholdAi,
  saveProfileAi, setHouseholdGrant, setHouseholdLimit, setOwnLimit, setProfileAiProblem,
} from '../db.ts';
import { broadcast } from '../events.ts';
import { log } from '../log.ts';
import { wakeScorer } from '../pipeline.ts';
import { getProfile, listProfiles } from '../profiles.ts';
import { canSee } from '../tenancy.ts';
import { open, seal } from '../secretBox.ts';

const NO_HOUSEHOLD_KEY = 'Chi gestisce Job Radar non ha messo una chiave di casa, o non la concede a questo profilo';
const CHANGED = 'Mentre controllavo la chiave il profilo è cambiato (di chi è, o la chiave di casa): riprova';
const BAD_LIMIT = `Scrivi un massimo in dollari, più di zero e fino a ${MAX_MONTHLY_LIMIT}, o toglilo`;

/** DeepSeek's credit is read again on these pages when older than this, and they wait for it this long at most */
const BALANCE_AGE_MS = 15 * 60_000;
const BALANCE_WAIT_MS = 4000;

/** A key checked with its company: undefined when it works, else why not (Italian), with the status to answer */
async function checkKey(provider: CloudProvider, key: string, model: string): Promise<{ code: 400 | 502; error: string } | undefined> {
  try {
    const problem = provider === 'deepseek' ? await checkDeepSeekKey(key, model) : await checkClaudeKey(claude.client(key), model);
    return problem ? { code: 400, error: problem } : undefined;
  } catch (err) {
    return { code: 502, error: `${PROVIDER[provider].company} ha risposto in modo inatteso: ${err instanceof Error ? err.message : err}` };
  }
}

/** Said when a typed key doesn't look like the company's */
const notTheirKey = (provider: CloudProvider): string => {
  const p = PROVIDER[provider];
  return `Non sembra una chiave ${p.company}: inizia con «${p.keyStart}». Copiala di nuovo dalla ${p.console}`;
};

/** A key sealed, or undefined (logged) when this computer can't seal it */
function sealed(key: string, what: string): string | undefined {
  try {
    return seal(key);
  } catch (err) {
    log(`[ai] ${what}: ${err instanceof Error ? err.message : err}`);
    return undefined;
  }
}
const CANT_SEAL = 'Non riesco a proteggere la chiave su questo computer: guarda i log di Job Radar';

/** Every profile by name: the household's view needs them all, as «Persone» */
const allProfiles = () => listProfiles().map((p) => ({ id: p.id, name: p.name }));

/**
 * «Quale AI usa» in Profilo: the AI on this computer or on the internet, with the person's own key or the
 * household's. A key is checked with the provider before it is saved, kept sealed (secretBox.ts) and never sent
 * back: only its last characters. Who sees the profile (tenancy.ts) may choose for it. The household's key and who
 * may use it are set in Impostazioni, by admins (access.ts).
 */
export function cloudAiRoutes(app: FastifyInstance): void {
  app.get<ServerRoute<'GET /api/profiles/:id/ai'>>('/api/profiles/:id/ai', async (req, reply) => {
    if (!getProfile(req.params.id)) return reply.code(404).send({ error: 'Profilo non trovato.' });
    await readProfileBalance(req.params.id, BALANCE_AGE_MS, BALANCE_WAIT_MS);
    return profileAiView(req.params.id);
  });

  // The limit of the person's own key: the household's is an admin's, in Impostazioni (below)
  app.put<ServerRoute<'PUT /api/profiles/:id/ai/limit'>>('/api/profiles/:id/ai/limit', async (req, reply) => {
    const id = req.params.id;
    if (!getProfile(id)) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const monthly = monthlyLimit(req.body?.monthly);
    if (monthly === undefined) return reply.code(400).send({ error: BAD_LIMIT });
    setOwnLimit(id, monthly);
    log(`[ai] profile ${id}: own key limit ${monthly === null ? 'removed' : `${monthly} $ a month`}`);
    // A higher limit: its postings that waited can go now
    wakeScorer();
    broadcast('status', {});
    return profileAiView(id);
  });

  app.put<ServerRoute<'PUT /api/profiles/:id/ai'>>('/api/profiles/:id/ai', { bodyLimit: 4096 }, async (req, reply) => {
    const id = req.params.id;
    if (!getProfile(id)) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const body = req.body ?? {};
    const { provider, model } = body;
    const chosen = typeof model === 'string' ? cloudModel(model) : undefined;
    if (!chosen || chosen.provider !== provider) return reply.code(400).send({ error: 'Scegli uno dei modelli della lista' });
    // The check with the company takes a moment: the profile may have been deleted or given to someone else meanwhile
    const owner = ownerOf(id);
    const stillTheirs = () => getProfile(id) !== undefined && ownerOf(id) === owner && (!req.person || canSee(req.person, id));
    // The household's key, when an admin set one and lets this profile use it
    if (body.household === true) {
      const key = householdKeyFor(id, chosen.provider);
      if (!key) return reply.code(400).send({ error: NO_HOUSEHOLD_KEY });
      const failed = await checkKey(chosen.provider, key, chosen.id);
      if (failed) return reply.code(failed.code).send({ error: failed.error });
      // Nor saved when the leave was taken away, or the key removed or changed, during the check
      if (!stillTheirs() || householdKeyFor(id, chosen.provider) !== key) return reply.code(409).send({ error: CHANGED });
      saveProfileAi(id, chosen.provider, chosen.id, 'household');
      log(`[ai] profile ${id} uses ${chosen.id} with the household key`);
      wakeScorer();
      broadcast('status', {});
      return profileAiView(id);
    }
    const typed = typeof body.key === 'string' ? body.key.trim() : '';
    if (typed && !PROVIDER[chosen.provider].key.test(typed)) return reply.code(400).send({ error: notTheirKey(chosen.provider) });
    // Without a new key the one it goes with stays (to change only the model): it must be there and readable
    const row = profileAiRow(id);
    const fromHousehold = !typed && row?.key_from === 'household';
    const saved = row && row.provider === chosen.provider
      ? (row.key_from === 'household' ? householdKeyFor(id, chosen.provider) : open(row.key_sealed))
      : undefined;
    const key = typed || saved;
    if (!key) {
      return reply.code(400).send({ error: fromHousehold ? NO_HOUSEHOLD_KEY : `Incolla la chiave della tua API ${PROVIDER[chosen.provider].company}` });
    }
    const failed = await checkKey(chosen.provider, key, chosen.id);
    if (failed) return reply.code(failed.code).send({ error: failed.error });
    if (!stillTheirs()) return reply.code(409).send({ error: CHANGED });
    const sealedKey = typed ? sealed(typed, `profile ${id}`) : undefined;
    if (typed && !sealedKey) return reply.code(500).send({ error: CANT_SEAL });
    saveProfileAi(id, chosen.provider, chosen.id, typed && sealedKey ? { sealed: sealedKey, hint: keyHint(typed) } : undefined);
    log(`[ai] profile ${id} uses ${chosen.id}${typed ? ' with a new key' : ''}`);
    // Its postings that waited for a working AI can go now
    wakeScorer();
    broadcast('status', {});
    return profileAiView(id);
  });

  app.delete<ServerRoute<'DELETE /api/profiles/:id/ai'>>('/api/profiles/:id/ai', async (req, reply) => {
    const id = req.params.id;
    if (!getProfile(id)) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const row = profileAiRow(id);
    if (row) {
      clearProfileAi(id);
      log(`[ai] profile ${id} is back on the AI of this computer, ${row.key_from === 'household' ? 'the household key stays' : 'its key deleted'}`);
      wakeScorer();
      broadcast('status', {});
    }
    return profileAiView(id);
  });

  // ---- the household's keys, one for each company (admins only: access.ts) ------------------------------

  app.get<ServerRoute<'GET /api/household-ai'>>('/api/household-ai', async () => {
    await readHouseholdBalance(BALANCE_AGE_MS, BALANCE_WAIT_MS);
    return householdAiView(allProfiles());
  });

  app.put<ServerRoute<'PUT /api/household-ai'>>('/api/household-ai', { bodyLimit: 4096 }, async (req, reply) => {
    const body = req.body ?? {};
    const provider = CLOUD_PROVIDERS.find((p) => p === body.provider);
    if (!provider) return reply.code(400).send({ error: 'Scegli Anthropic o DeepSeek' });
    const typed = typeof body.key === 'string' ? body.key.trim() : '';
    if (!PROVIDER[provider].key.test(typed)) return reply.code(400).send({ error: notTheirKey(provider) });
    const failed = await checkKey(provider, typed, defaultModelOf(provider));
    if (failed) return reply.code(failed.code).send({ error: failed.error });
    const sealedKey = sealed(typed, `${provider} household key`);
    if (!sealedKey) return reply.code(500).send({ error: CANT_SEAL });
    saveHouseholdAi(provider, sealedKey, keyHint(typed));
    // A new key: what the old one met (credit finished, key refused) says nothing about it
    const users = householdKeyUsers(provider);
    for (const id of users) setProfileAiProblem(id, null);
    log(`[ai] new ${provider} household key, used by ${users.length} profile(s)`);
    wakeScorer();
    broadcast('status', {});
    return householdAiView(allProfiles());
  });

  app.delete<ServerRoute<'DELETE /api/household-ai/:provider'>>('/api/household-ai/:provider', async (req, reply) => {
    const provider = CLOUD_PROVIDERS.find((p) => p === req.params.provider);
    if (!provider) return reply.code(404).send({ error: 'Azienda sconosciuta' });
    if (householdAiRow(provider)) {
      const back = clearHouseholdAi(provider);
      log(`[ai] ${provider} household key deleted: ${back.length} profile(s) back on the AI of this computer`);
      wakeScorer();
      broadcast('status', {});
    }
    return householdAiView(allProfiles());
  });

  app.put<ServerRoute<'PUT /api/household-ai/profiles/:profileId'>>('/api/household-ai/profiles/:profileId', async (req, reply) => {
    const id = req.params.profileId;
    if (!getProfile(id)) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const { granted } = req.body ?? {};
    const hasLimit = req.body !== null && typeof req.body === 'object' && 'monthlyLimit' in req.body;
    const limit = hasLimit ? monthlyLimit(req.body?.monthlyLimit) : null;
    if ((granted !== undefined && typeof granted !== 'boolean') || (granted === undefined && !hasLimit)) {
      return reply.code(400).send({ error: 'Dati non validi' });
    }
    if (limit === undefined) return reply.code(400).send({ error: BAD_LIMIT });
    if (granted !== undefined && setHouseholdGrant(id, granted)) {
      log(`[ai] profile ${id} may no longer use the household key: back on the AI of this computer`);
      wakeScorer();
      broadcast('status', {});
    }
    if (hasLimit) {
      // A limit goes with the leave: none without it
      if (!householdGranted(id)) return reply.code(400).send({ error: 'Prima concedi la chiave di casa a questo profilo' });
      setHouseholdLimit(id, limit);
      log(`[ai] profile ${id}: household key limit ${limit === null ? 'removed' : `${limit} $ a month`}`);
      wakeScorer();
      broadcast('status', {});
    }
    return householdAiView(allProfiles());
  });
}
