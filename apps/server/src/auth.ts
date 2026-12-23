import { argon2, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { SESSION_DAYS } from '../../../shared/rules.ts';
import type { AuthState, Me, Person, PersonToPick } from '../../../shared/types.ts';
import { fromThisComputer } from './access.ts';
import { config } from './config.ts';
import { addSession, endSession, firstProfileOf, people, peopleCount, photoOf, renewSession, sessionOf } from './db.ts';

// Signing in, with AUTH_MODE=household: each person of the home taps their name («Chi sei?») and, if they set one,
// types a PIN. A device then stays signed in by a session cookie (SESSION_DAYS since last used). From another device
// the household's password (UI_PASSWORD) is asked once, at sign-in, instead of the browser's own box on every visit.
// PINs are kept as argon2id hashes (OWASP's minimum: 19 MiB, 2 passes), sessions as the SHA-256 of a 256-bit token.
// Wrong passwords and PINs count towards the per-address block of access.ts, and per person too.

declare module 'fastify' {
  interface FastifyRequest {
    /** Who is signed in (AUTH_MODE=household; set by access.ts for every API call but the sign-in screen's) */
    person?: Person;
  }
}

// ---- PINs ---------------------------------------------------------------------------------------------

const ARGON = { memory: 19_456, passes: 2, parallelism: 1 };
const TAG_BYTES = 32;

function derive(pin: string, nonce: Buffer, p: typeof ARGON): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2('argon2id', { message: pin, nonce, tagLength: TAG_BYTES, ...p }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

const b64 = (b: Buffer) => b.toString('base64').replace(/=+$/, '');

/** A PIN's hash, in the usual PHC form ("$argon2id$v=19$m=19456,t=2,p=1$salt$hash") */
export async function hashPin(pin: string): Promise<string> {
  const nonce = randomBytes(16);
  const key = await derive(pin, nonce, ARGON);
  return `$argon2id$v=19$m=${ARGON.memory},t=${ARGON.passes},p=${ARGON.parallelism}$${b64(nonce)}$${b64(key)}`;
}

const PHC = /^\$argon2id\$v=19\$m=(\d{1,7}),t=(\d{1,2}),p=(\d)\$([A-Za-z0-9+/]{16,})\$([A-Za-z0-9+/]{16,})$/;

/** Does the PIN match the hash? (in constant time; a malformed hash matches nothing) */
export async function pinMatches(pin: string, hash: string): Promise<boolean> {
  const m = PHC.exec(hash);
  if (!m) return false;
  const [memory, passes, parallelism] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (memory > 1 << 20 || passes < 1 || parallelism < 1) return false;
  const expected = Buffer.from(m[5]!, 'base64');
  const key = await derive(pin, Buffer.from(m[4]!, 'base64'), { memory, passes, parallelism });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

// ---- the session cookie -----------------------------------------------------------------------------

/** Under HTTPS the cookie gets the __Host- prefix and Secure; on the home network's plain HTTP it can't have them */
const COOKIE = 'jr_session';
const SECURE_COOKIE = '__Host-jr_session';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const DAY_MS = 86_400_000;

/**
 * Did the browser come through HTTPS? A name without a port is reached through a forwarder on 443 (Tailscale
 * serve: see ALLOWED_HOSTS); this computer and the home network use the app's own port, over HTTP.
 */
const overHttps = (req: FastifyRequest) => req.headers['x-forwarded-proto'] === 'https' || !/:\d+$/.test(req.headers.host ?? '');

function cookie(req: FastifyRequest, token: string, days: number): string {
  const secure = overHttps(req);
  return [
    `${secure ? SECURE_COOKIE : COOKIE}=${token}`, 'Path=/', `Max-Age=${Math.round(days * 86_400)}`, 'HttpOnly', 'SameSite=Strict',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

function tokenOf(req: FastifyRequest): string | undefined {
  const jar = new Map((req.headers.cookie ?? '').split(';').map((c) => {
    const i = c.indexOf('=');
    return [c.slice(0, i).trim(), c.slice(i + 1).trim()] as const;
  }));
  const token = jar.get(SECURE_COOKIE) ?? jar.get(COOKIE);
  return token && TOKEN.test(token) ? token : undefined;
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const expiry = (now = Date.now()) => new Date(now + SESSION_DAYS * DAY_MS).toISOString();

/** Sign this device in as the person: always a new session (the one it had, if any, ends) */
export function startSession(req: FastifyRequest, reply: FastifyReply, userId: string): void {
  const old = tokenOf(req);
  if (old) endSession(hashToken(old));
  const token = randomBytes(32).toString('base64url');
  addSession(hashToken(token), userId, expiry());
  reply.header('Set-Cookie', cookie(req, token, SESSION_DAYS));
}

/**
 * Who is signed in on this request (AUTH_MODE=household), undefined when nobody. A session used a day or more after
 * it was last renewed lasts SESSION_DAYS more (`reply`: where the longer cookie goes).
 */
export function signedIn(req: FastifyRequest, reply?: FastifyReply): Person | undefined {
  const token = tokenOf(req);
  if (!token) return undefined;
  const hash = hashToken(token);
  const session = sessionOf(hash);
  if (!session) return undefined;
  // An admin without a PIN only on this computer, also when made admin or their PIN removed after signing in elsewhere
  if (session.person.role === 'admin' && !session.person.hasPin && !fromThisComputer(req)) return undefined;
  if (reply && Date.now() - Date.parse(session.renewedAt) >= DAY_MS) {
    renewSession(hash, expiry());
    reply.header('Set-Cookie', cookie(req, token, SESSION_DAYS));
  }
  return session.person;
}

/** «Esci»: the session ends here and the cookie goes */
export function stopSession(req: FastifyRequest, reply: FastifyReply): void {
  const token = tokenOf(req);
  if (token) endSession(hashToken(token));
  reply.header('Set-Cookie', cookie(req, '', 0));
}

/** The token hash of this request's session, to keep it when the person's other sessions end */
export function sessionKey(req: FastifyRequest): string | undefined {
  const token = tokenOf(req);
  return token && hashToken(token);
}

// ---- what the sign-in screen needs --------------------------------------------------------------------

/** The person with their first profile and its photo */
function meOf(who: Person): Me {
  const profileId = firstProfileOf(who.id);
  return { ...who, profileId, photo: profileId && photoOf(profileId) };
}

/** «Chi sei?» with the photos (#337): for this computer only, as that page is seen before any PIN */
export const peopleToPick = (): PersonToPick[] => people().map((who) => {
  const { photo } = meOf(who);
  return photo ? { ...who, photo } : who;
});

/** The sign-in screen's state for this request, `user` being who is signed in on it (undefined: nobody) */
export function authState(req: FastifyRequest, user: Person | undefined): AuthState {
  const thisComputer = fromThisComputer(req);
  if (config.authMode !== 'household') {
    return { mode: 'none', user: null, door: false, firstRun: false, thisComputer, people: null };
  }
  const nobody = peopleCount() === 0;
  return {
    mode: 'household',
    user: user ? meOf(user) : null,
    door: !thisComputer && !user,
    firstRun: nobody,
    thisComputer,
    people: thisComputer && !user && !nobody ? peopleToPick() : null,
  };
}
