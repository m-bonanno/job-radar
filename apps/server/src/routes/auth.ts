import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ServerRoute } from '../../../../shared/api.ts';
import { personName, pinInput } from '../../../../shared/rules.ts';
import type { UserRole } from '../../../../shared/types.ts';
import { fromThisComputer, guessLock, passwordMatches, rightGuess, tooManyGuesses, wrongGuess } from '../access.ts';
import { authState, hashPin, peopleToPick, pinMatches, sessionKey, signedIn, startSession, stopSession } from '../auth.ts';
import { config } from '../config.ts';
import {
  addPerson, adoptOrphanProfiles, clearProfileAi, endSessionsOf, nameTaken, ownerOf, people, peopleCount, peopleWithProfiles, person,
  pinHashOf, profileAiRow, removePerson, setOwner, updatePerson,
} from '../db.ts';
import { broadcast } from '../events.ts';
import { log } from '../log.ts';
import { wakeScorer } from '../pipeline.ts';
import { getProfile, listProfiles } from '../profiles.ts';

/** Wrong PINs for one person, from any address, before they wait (the per-address block comes first) */
const PIN_MAX_FAILURES = 10;
const pinKey = (userId: string) => `pin:${userId}`;
const ROLES: readonly UserRole[] = ['admin', 'member'];
const newPersonId = () => randomBytes(6).toString('hex');
const SAME_NAME = { error: 'C’è già una persona con questo nome: scegline uno che vi distingua' };

/** These routes exist only with AUTH_MODE=household: a reply when it is off */
function offUnlessHousehold(reply: FastifyReply) {
  return config.authMode === 'household'
    ? undefined
    : reply.code(404).send({ error: 'Job Radar è impostato per entrare senza nome e PIN (AUTH_MODE)' });
}

/** Is it the person's PIN? A wrong one counts for `key`. A number: until when to wait */
async function checkPin(req: FastifyRequest, pin: unknown, hash: string, key: string): Promise<boolean | number> {
  const right = typeof pin === 'string' && await pinMatches(pin, hash);
  const locked = guessLock(req, key);
  if (locked) return locked;
  if (!right) wrongGuess(req, key, PIN_MAX_FAILURES);
  return right;
}

/** Signing in («Chi sei?», PIN, «Esci») and «Persone» in Impostazioni: see auth.ts */
export function authRoutes(app: FastifyInstance): void {
  app.get<ServerRoute<'GET /api/auth'>>('/api/auth', async (req, reply) =>
    authState(req, config.authMode === 'household' ? signedIn(req, reply) : undefined));

  // Another device: the household's password first, then the names
  app.post<ServerRoute<'POST /api/auth/people'>>('/api/auth/people', async (req, reply) => {
    const off = offUnlessHousehold(reply);
    if (off) return off;
    if (fromThisComputer(req)) return peopleToPick();
    const locked = guessLock(req);
    if (locked) return tooManyGuesses(reply, locked);
    if (typeof req.body?.password !== 'string' || !passwordMatches(req.body.password)) {
      wrongGuess(req);
      return reply.code(401).send({ error: 'Password di casa sbagliata' });
    }
    rightGuess(req);
    return people();
  });

  app.post<ServerRoute<'POST /api/auth/sign-in'>>('/api/auth/sign-in', async (req, reply) => {
    const off = offUnlessHousehold(reply);
    if (off) return off;
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const here = fromThisComputer(req);
    // A person's wrong PINs on this computer count apart: those from other devices can't lock them out of it
    const personKey = here ? `${pinKey(userId)}:here` : pinKey(userId);
    const locked = guessLock(req, personKey);
    if (locked) return tooManyGuesses(reply, locked);
    if (!here && (typeof req.body?.password !== 'string' || !passwordMatches(req.body.password))) {
      wrongGuess(req);
      return reply.code(401).send({ error: 'Password di casa sbagliata' });
    }
    const hash = pinHashOf(userId);
    const who = person(userId);
    if (hash === undefined || !who) return reply.code(400).send({ error: 'Questa persona non c’è più: ricarica la pagina' });
    // The household's password alone would open Impostazioni to everyone who knows it
    if (!here && who.role === 'admin' && hash === null) {
      return reply.code(403).send({
        error: 'Chi gestisce Job Radar entra da un altro dispositivo solo con un PIN: mettilo prima da questo computer (il tuo nome in alto → «PIN»).',
      });
    }
    const right = hash === null || await checkPin(req, req.body?.pin, hash, personKey);
    if (typeof right === 'number') return tooManyGuesses(reply, right);
    if (!right) return reply.code(401).send({ error: 'PIN sbagliato' });
    rightGuess(req, personKey);
    startSession(req, reply, userId);
    return authState(req, who);
  });

  // The very first person, an admin, from this computer only: the profiles that exist become theirs
  app.post<ServerRoute<'POST /api/auth/first-user'>>('/api/auth/first-user', async (req, reply) => {
    const off = offUnlessHousehold(reply);
    if (off) return off;
    if (!fromThisComputer(req)) return reply.code(403).send({ error: 'La prima persona si crea dal computer dove gira Job Radar' });
    if (peopleCount() > 0) return reply.code(409).send({ error: 'C’è già qualcuno: ricarica la pagina ed entra con il tuo nome' });
    const name = personName(req.body?.name);
    if (typeof name !== 'string') return reply.code(400).send(name);
    const pin = pinInput(req.body?.pin);
    if (pin !== null && typeof pin !== 'string') return reply.code(400).send(pin);
    const pinHash = pin ? await hashPin(pin) : null;
    // Checked again after the wait: two first people at once make only one
    if (peopleCount() > 0) return reply.code(409).send({ error: 'C’è già qualcuno: ricarica la pagina ed entra con il tuo nome' });
    const id = newPersonId();
    const who = addPerson(id, name, 'admin', pinHash);
    adoptOrphanProfiles(id);
    startSession(req, reply, id);
    return authState(req, who);
  });

  app.post<ServerRoute<'POST /api/auth/sign-out'>>('/api/auth/sign-out', async (req, reply) => {
    const off = offUnlessHousehold(reply);
    if (off) return off;
    stopSession(req, reply);
    return authState(req, undefined);
  });

  // The account menu's PIN («Cambia il PIN», «Togli il PIN»): set, change or remove one's own (the current one first, if there is one); other devices sign in again
  app.put<ServerRoute<'PUT /api/auth/pin'>>('/api/auth/pin', async (req, reply) => {
    const off = offUnlessHousehold(reply);
    if (off) return off;
    const me = req.person!;
    const locked = guessLock(req, pinKey(me.id));
    if (locked) return tooManyGuesses(reply, locked);
    const hash = pinHashOf(me.id);
    const right = !hash || await checkPin(req, req.body?.current, hash, pinKey(me.id));
    if (typeof right === 'number') return tooManyGuesses(reply, right);
    if (!right) return reply.code(401).send({ error: 'Il PIN attuale non è giusto' });
    const pin = pinInput(req.body?.pin);
    if (pin !== null && typeof pin !== 'string') return reply.code(400).send(pin);
    if (pin === null && me.role === 'admin' && !fromThisComputer(req)) {
      return reply.code(403).send({ error: 'Chi gestisce Job Radar può togliere il PIN solo dal computer dove gira Job Radar' });
    }
    updatePerson(me.id, { pinHash: pin ? await hashPin(pin) : null });
    rightGuess(req, pinKey(me.id));
    endSessionsOf(me.id, sessionKey(req));
    return person(me.id)!;
  });

  // ---- «Persone» (admins only: access.ts) --------------------------------------------------------------

  // Every profile's name, also the ones the admin doesn't see (tenancy.ts), to say whose it is
  app.get<ServerRoute<'GET /api/users'>>('/api/users', async (_req, reply) => offUnlessHousehold(reply) ?? {
    people: peopleWithProfiles(),
    profiles: listProfiles().map((p) => {
      const ai = profileAiRow(p.id);
      return { id: p.id, name: p.name, cloud: ai ? (ai.key_from === 'household' ? 'household' as const : 'own' as const) : null };
    }),
  });

  app.post<ServerRoute<'POST /api/users'>>('/api/users', async (req, reply) => {
    const off = offUnlessHousehold(reply);
    if (off) return off;
    const name = personName(req.body?.name);
    if (typeof name !== 'string') return reply.code(400).send(name);
    const role = req.body?.role;
    if (!ROLES.includes(role as UserRole)) return reply.code(400).send({ error: 'Ruolo non valido' });
    if (nameTaken(name)) return reply.code(409).send(SAME_NAME);
    const id = newPersonId();
    addPerson(id, name, role as UserRole, null);
    return peopleWithProfiles().find((p) => p.id === id)!;
  });

  // A new name, another role, or the PIN taken away (a forgotten PIN: the person then sets a new one)
  app.put<ServerRoute<'PUT /api/users/:id'>>('/api/users/:id', async (req, reply) => {
    const off = offUnlessHousehold(reply);
    if (off) return off;
    const { id } = req.params;
    if (!person(id)) return reply.code(404).send({ error: 'Persona non trovata' });
    const body = req.body ?? {};
    const name = body.name === undefined ? undefined : personName(body.name);
    if (name !== undefined && typeof name !== 'string') return reply.code(400).send(name);
    if (name !== undefined && nameTaken(name, id)) return reply.code(409).send(SAME_NAME);
    if (body.role !== undefined && !ROLES.includes(body.role as UserRole)) return reply.code(400).send({ error: 'Ruolo non valido' });
    const clearPin = body.clearPin === true;
    if (!updatePerson(id, { name, role: body.role as UserRole | undefined, pinHash: clearPin ? null : undefined })) {
      return reply.code(409).send({ error: 'Serve almeno una persona che gestisce Job Radar' });
    }
    if (clearPin) {
      // A forgotten PIN may be known to someone else: the devices signed in with it sign in again
      endSessionsOf(id, id === req.person?.id ? sessionKey(req) : undefined);
      for (const key of [pinKey(id), `${pinKey(id)}:here`]) rightGuess(req, key);
    }
    return peopleWithProfiles().find((p) => p.id === id)!;
  });

  app.delete<ServerRoute<'DELETE /api/users/:id'>>('/api/users/:id', async (req, reply) => {
    const off = offUnlessHousehold(reply);
    if (off) return off;
    if (!person(req.params.id)) return reply.code(404).send({ error: 'Persona non trovata' });
    const theirs = peopleWithProfiles().find((p) => p.id === req.params.id)?.profileIds ?? [];
    if (!removePerson(req.params.id)) return reply.code(409).send({ error: 'Serve almeno una persona che gestisce Job Radar' });
    // Their profiles become nobody's: the AI on the internet was their choice (and their own key, their credit), so
    // the profiles go back to the AI on this computer, as when a profile changes hands
    const backHome = theirs.filter((id) => profileAiRow(id) !== undefined);
    for (const id of backHome) clearProfileAi(id);
    if (backHome.length) {
      log(`[ai] person removed: ${backHome.length} profile(s) back on the AI of this computer`);
      wakeScorer();
      broadcast('status', {});
    }
    return { ok: true as const };
  });

  // Whose a profile is (null: nobody's, the admins see it)
  app.put<ServerRoute<'PUT /api/profiles/:id/owner'>>('/api/profiles/:id/owner', async (req, reply) => {
    const off = offUnlessHousehold(reply);
    if (off) return off;
    if (!getProfile(req.params.id)) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const userId = req.body?.userId ?? null;
    if (userId !== null && typeof userId !== 'string') return reply.code(400).send({ error: 'Persona non valida' });
    const before = ownerOf(req.params.id);
    if (!setOwner(req.params.id, userId)) return reply.code(400).send({ error: 'Persona non trovata' });
    // The AI on the internet was the previous person's choice for this profile's CV, and its own key is theirs, paid
    // with their credit: neither passes with the profile. It goes back to the AI on this computer until the new person
    // chooses (the household's key stays, and so does the admin's leave to use it).
    const ai = before !== userId ? profileAiRow(req.params.id) : undefined;
    if (ai) {
      clearProfileAi(req.params.id);
      const from = ai.key_from === 'household' ? 'household' as const : 'own' as const;
      log(`[ai] profile ${req.params.id} changed hands: back on the AI of this computer${from === 'own' ? ', its key deleted' : ''}`);
      wakeScorer();
      broadcast('status', {});
      return { ok: true as const, aiOff: from };
    }
    return { ok: true as const };
  });
}
