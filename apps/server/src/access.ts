import { timingSafeEqual } from 'node:crypto';
import { hostname, networkInterfaces } from 'node:os';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { signedIn } from './auth.ts';
import { UI_PASSWORD_MIN } from '../../../shared/rules.ts';
import { config } from './config.ts';

// Who may talk to the server.
// - Host header: only names this machine answers to. Blocks DNS rebinding (a web page
//   whose domain suddenly resolves to 127.0.0.1 would send its own name as Host).
// - Writes (POST/PUT/PATCH/DELETE): JSON body only and, when the browser says where the
//   request comes from (Origin), it must be this app. Blocks cross-site forms and fetches.
// - This machine needs no password when the browser opens it by a loopback name (127.0.0.1,
//   localhost); other devices use HTTP Basic auth, with a per-IP lockout after repeated wrong passwords.
// - The desktop app (#168): every account of the computer reaches 127.0.0.1, so only its own window counts as this
//   machine. The shell makes a secret at each launch (JOB_RADAR_LOCAL_TOKEN) and opens the window at /?local=<it>;
//   the reply puts it in a cookie and sends the window on to the address without it. A browser on this computer
//   then needs the password, like another device.
// - With AUTH_MODE=household every API call needs a person signed in (auth.ts) instead, from this computer too;
//   the page itself loads freely (it holds the sign-in screen, nothing personal), Impostazioni, Stato's actions
//   and «Persone» are for admins. Other devices still need UI_PASSWORD set: it is asked once, at sign-in.
// - A forwarder on this machine (Tailscale serve, nginx, socat, an SSH tunnel) makes requests come from
//   loopback. Such a request needs the password when it carries a proxy's header, or when it asks for any
//   name other than a loopback one (a browser on this PC that opens the LAN address connects from it, so it
//   isn't loopback anyway). There is no trustProxy: the forwarded address only keys the lockout.

const VITE_DEV_PORT = 5173;
const LOOPBACK_NAMES = ['127.0.0.1', 'localhost', '[::1]'];
/** The development UI's origin (npm run dev:web) is accepted only outside the production image */
const DEV = process.env.NODE_ENV !== 'production';

export const isLoopback = (ip: string) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

/** HOST opens the UI to the other devices of the network (it then needs UI_PASSWORD) */
export const listensOnNetwork = !isLoopback(config.host) && config.host !== 'localhost';

/**
 * UI_PASSWORD guards Job Radar (other devices on the network, or a forwarder's names in ALLOWED_HOSTS) and is shorter
 * than UI_PASSWORD_MIN: Job Radar still starts (a household already uses it), and Stato asks for a longer one
 */
export function weakPassword(password = config.uiPassword, guards = listensOnNetwork || config.allowedHosts.length > 0): boolean {
  return guards && Boolean(password) && password!.length < UI_PASSWORD_MIN;
}

/** VPN tunnels (tun, tap, wg, Tailscale, NordLynx, macOS utun…): their addresses are not the home network's */
const VPN_INTERFACE = /^(tun|tap|wg|utun|ppp|ipsec|zt|tailscale|nordlynx|proton)|vpn|wireguard|mullvad|zerotier/i;
/** Container and virtual machine bridges (Docker, libvirt, VirtualBox, VMware): only this computer reaches them */
const BRIDGE_INTERFACE = /^(docker|br-|veth|virbr|vboxnet|vmnet|lxcbr|cni|podman)/;

/**
 * The addresses a phone on the same Wi-Fi opens Job Radar at («Dal telefono»): private IPv4 addresses of the
 * network cards, never a VPN tunnel's (it reaches another network) nor a virtual bridge's
 */
export function lanAddresses(interfaces: Record<string, { address: string; family: string; internal: boolean }[] | undefined>): string[] {
  const ips = Object.entries(interfaces)
    .filter(([name]) => !VPN_INTERFACE.test(name) && !BRIDGE_INTERFACE.test(name))
    .flatMap(([, list]) => list ?? [])
    .filter((a) => a.family === 'IPv4' && !a.internal && /^(10|172\.(1[6-9]|2\d|3[01])|192\.168)\./.test(a.address))
    .map((a) => a.address);
  return [...new Set(ips)];
}

/** Headers a reverse proxy adds: the request came from another device, through this machine */
const PROXY_HEADERS = [
  'x-forwarded-for', 'forwarded', 'x-real-ip', 'tailscale-user-login', 'x-forwarded-host', 'x-forwarded-proto',
  'x-forwarded-port', 'via', 'cf-connecting-ip', 'true-client-ip', 'x-client-ip',
];
const viaProxy = (req: FastifyRequest) => PROXY_HEADERS.some((h) => req.headers[h] !== undefined);

/** "127.0.0.1:4317", "localhost:5173": the names a browser on this machine uses */
function loopbackHost(host: string | undefined): boolean {
  const h = (host ?? '').toLowerCase();
  return LOOPBACK_NAMES.some((n) => h === `${n}:${config.port}` || (DEV && h === `${n}:${VITE_DEV_PORT}`));
}

/** From loopback, by a loopback name, not through a proxy: a program of this computer, whichever account runs it */
const fromLoopback = (req: FastifyRequest) => isLoopback(req.ip) && loopbackHost(req.headers.host) && !viaProxy(req);

/** The desktop window's cookie (#168): the launch's secret, set from ?local= on the address the window opens */
const LOCAL_COOKIE = 'jr_local';

/** Is this the launch's secret? (in constant time; false when there is none) */
function isLocalToken(given: string | undefined): boolean {
  if (!config.localToken || !given) return false;
  const [a, b] = [Buffer.from(given), Buffer.from(config.localToken)];
  return a.length === b.length && timingSafeEqual(a, b);
}

function cookieValue(req: FastifyRequest, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

/**
 * This machine's own browser: from loopback, by a loopback name, not through a proxy; with the desktop app, only its
 * window (the launch's secret in its cookie)
 */
export const fromThisComputer = (req: FastifyRequest) =>
  fromLoopback(req) && (!config.localToken || isLocalToken(cookieValue(req, LOCAL_COOKIE)));

/**
 * The desktop window's first request, /?local=<the launch's secret> (#168): the address to send it on to, without the
 * secret (so it stays out of the history and the address bar), and the cookie to set. Undefined for any other request,
 * a wrong secret included: it then goes on like one without it
 */
export function localSignIn(req: FastifyRequest): { to: string; cookie: string } | undefined {
  if (!config.localToken || (req.method !== 'GET' && req.method !== 'HEAD') || !req.url.includes('local=')) return undefined;
  const url = new URL(req.url, 'http://this-computer');
  if (!fromLoopback(req) || !isLocalToken(url.searchParams.get('local') ?? undefined)) return undefined;
  url.searchParams.delete('local');
  // One leading slash: «//name» would send the window to another site
  return { to: `/${url.pathname.replace(/^\/+/, '')}${url.search}`, cookie: `${LOCAL_COOKIE}=${config.localToken}; Path=/; HttpOnly; SameSite=Strict` };
}

/** Why a request without the password stops: another device, or with the desktop app a browser on this computer */
function noPasswordText(req: FastifyRequest): string {
  return config.localToken && fromLoopback(req)
    ? "Job Radar si apre dalla sua finestra: aprilo come ogni programma. Per aprirlo da un browser serve una password: la "
      + 'spiega il file .env nella cartella dei dati (Impostazioni → App sul computer → «Apri la cartella dei dati»).'
    : 'Per aprire Job Radar da un altro dispositivo scrivi una password in UI_PASSWORD nel file .env e riavvia.';
}

/**
 * Files a phone fetches to install the app, without sending the password: name and icons only, nothing
 * personal; and the libraries' licences (the desktop window opens them in the browser). Everything else (the page
 * itself included) still needs it from another device.
 */
const PUBLIC_FILES = new Set([
  '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/licenses.txt',
]);

/**
 * The last for= of an RFC 7239 Forwarded header (the one the nearest proxy added). Split by hand: the header is the
 * client's to write, and a regex over all of it could be made slow
 */
export function lastForwardedFor(header: unknown): string {
  let last = '';
  for (const element of String(header ?? '').split(',')) {
    for (const pair of element.split(';')) {
      const eq = pair.indexOf('=');
      if (eq < 0 || pair.slice(0, eq).trim().toLowerCase() !== 'for') continue;
      const value = pair.slice(eq + 1).trim().replace(/^"(.*)"$/, '$1').trim();
      if (value) last = value;
    }
  }
  return last;
}

/**
 * Who a wrong-password lockout applies to: the device, or for a request through a proxy on this machine the
 * address the nearest proxy added (the last X-Forwarded-For entry: the first ones are the client's to choose)
 */
function clientKey(req: FastifyRequest): string {
  if (fromThisComputer(req)) return 'this-computer';
  if (!isLoopback(req.ip)) return req.ip;
  const list = String(req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const forwarded = list.at(-1) || String(req.headers['x-real-ip'] ?? '').trim() || lastForwardedFor(req.headers.forwarded);
  return `proxy:${forwarded || 'unknown'}`;
}

function computeAllowedHosts(): Set<string> {
  const port = config.port;
  const names = new Set<string>();
  for (const name of LOOPBACK_NAMES) {
    names.add(`${name}:${port}`);
    if (DEV) names.add(`${name}:${VITE_DEV_PORT}`); // `npm run dev:web` (Vite proxy keeps the browser's Host)
  }
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4') names.add(`${a.address}:${port}`);
  }
  const host = hostname().toLowerCase();
  names.add(`${host}:${port}`);
  names.add(`${host}.local:${port}`);
  for (const extra of config.allowedHosts) {
    if (extra.includes(':') && !extra.endsWith(']')) names.add(extra);
    else {
      // A name without port: through HTTPS (a proxy on 443) and straight to this port
      names.add(extra);
      names.add(`${extra}:${port}`);
    }
  }
  return names;
}

// Network addresses can change (DHCP, VPN): recompute at most once a minute on a miss
let allowed = computeAllowedHosts();
let computedAt = Date.now();
function hostAllowed(host: string | undefined): boolean {
  if (!host) return false;
  const h = host.toLowerCase();
  if (allowed.has(h)) return true;
  if (Date.now() - computedAt > 60_000) {
    allowed = computeAllowedHosts();
    computedAt = Date.now();
    return allowed.has(h);
  }
  return false;
}

function originAllowed(origin: string): boolean {
  try {
    const u = new URL(origin);
    return (u.protocol === 'http:' || u.protocol === 'https:') && hostAllowed(u.host);
  } catch {
    return false; // includes "null" (sandboxed iframes, file://)
  }
}

/** Is this the password in UI_PASSWORD? (in constant time; false when none is set) */
export function passwordMatches(given: string): boolean {
  if (!config.uiPassword) return false;
  const [a, b] = [Buffer.from(given), Buffer.from(config.uiPassword)];
  return a.length === b.length && timingSafeEqual(a, b);
}

function passwordOk(header: string | undefined): boolean {
  if (!header?.startsWith('Basic ')) return false;
  const decoded = Buffer.from(header.slice(6), 'base64').toString();
  return passwordMatches(decoded.slice(decoded.indexOf(':') + 1));
}

// ---- wrong-password lockout -------------------------------------------------

const MAX_FAILURES = 5;
const WINDOW_MS = 10 * 60_000;
const LOCK_MS = 10 * 60_000;
/** All wrong passwords through a proxy together: past this, every proxied request waits (headers can't be trusted) */
const PROXY_MAX_FAILURES = 20;
const PROXY_KEY = 'proxy:*';
/**
 * All wrong passwords and PINs from other devices together: one guesser using many addresses waits too (#168). Ten
 * locked-out devices' worth, so a mistyped PIN in the household never reaches it
 */
const NETWORK_MAX_FAILURES = 50;
const NETWORK_KEY = 'network:*';
const failures = new Map<string, { count: number; since: number; lockedUntil: number }>();

function lockedUntil(ip: string): number {
  const f = failures.get(ip);
  return f && f.lockedUntil > Date.now() ? f.lockedUntil : 0;
}

function recordFailure(ip: string, max = MAX_FAILURES): void {
  const t = Date.now();
  if (failures.size > 1000) {
    for (const [k, v] of failures) if (v.lockedUntil < t && t - v.since > WINDOW_MS) failures.delete(k);
  }
  let f = failures.get(ip);
  if (!f || t - f.since > WINDOW_MS) f = { count: 0, since: t, lockedUntil: 0 };
  f.count++;
  if (f.count >= max) f.lockedUntil = t + LOCK_MS;
  failures.set(ip, f);
}

/** A wrong password or PIN from this request: counted for its address, and for every proxied request together */
export function wrongGuess(req: FastifyRequest, alsoKey?: string, alsoMax?: number): void {
  recordFailure(clientKey(req));
  if (isLoopback(req.ip) && !fromThisComputer(req)) recordFailure(PROXY_KEY, PROXY_MAX_FAILURES);
  if (!isLoopback(req.ip)) recordFailure(NETWORK_KEY, NETWORK_MAX_FAILURES);
  if (alsoKey) recordFailure(alsoKey, alsoMax);
}

/** Until when this request may not guess again (0: it may), `alsoKey` too (a person's PIN) */
export function guessLock(req: FastifyRequest, alsoKey?: string): number {
  const proxied = isLoopback(req.ip) && !fromThisComputer(req);
  return lockedUntil(clientKey(req)) || (proxied ? lockedUntil(PROXY_KEY) : 0) || (!isLoopback(req.ip) ? lockedUntil(NETWORK_KEY) : 0)
    || (alsoKey ? lockedUntil(alsoKey) : 0);
}

/** A right password or PIN: this address starts counting again (`alsoKey` too) */
export function rightGuess(req: FastifyRequest, alsoKey?: string): void {
  failures.delete(clientKey(req));
  if (alsoKey) failures.delete(alsoKey);
}

/** «riprova tra 7 minuti»: how long a locked request still waits, in whole minutes (at least one) */
export function waitText(until: number, now = Date.now()): string {
  const minutes = Math.max(1, Math.ceil((until - now) / 60_000));
  return minutes === 1 ? 'riprova tra un minuto' : `riprova tra ${minutes} minuti`;
}

/** Tell a request that guessed too often to wait, and for how long (the sign-in screen shows the text) */
export function tooManyGuesses(reply: FastifyReply, until: number) {
  reply.header('Retry-After', String(Math.ceil((until - Date.now()) / 1000)));
  return reply.code(429).send({ error: `Troppi tentativi: ${waitText(until)}.` });
}

// ---- household sign-in (AUTH_MODE=household) ------------------------------------------------

/** What the sign-in screen calls before anyone is signed in */
const OPEN_ROUTES = new Set([
  'GET /api/auth', 'POST /api/auth/people', 'POST /api/auth/sign-in', 'POST /api/auth/first-user', 'POST /api/auth/sign-out',
]);

/**
 * Only admins: Impostazioni (settings, models, the employers' refresh, the household's key of the AI on the
 * internet and who may use it), searching the sources now, checking for a new version and updating the desktop app, «Persone» and
 * whose a profile is, Stato's distances and «Posizione sbagliata?» reports. Stato's page is hidden from the others, but its data drives the status icon in the header.
 * Keyed as in ApiRoutes (shared/api.ts): the method and the route's pattern.
 */
export const ADMIN_ROUTES: ReadonlySet<string> = new Set([
  'GET /api/settings', 'PUT /api/settings', 'GET /api/companies/refresh', 'POST /api/companies/refresh',
  'GET /api/models', 'POST /api/models/download', 'POST /api/models/cancel', 'POST /api/models/select', 'POST /api/models/remove', 'POST /api/models/own', 'POST /api/models/off',
  'POST /api/poll', 'POST /api/update/check', 'POST /api/update/install', 'PUT /api/desktop', 'PUT /api/desktop/phone', 'PUT /api/desktop/household', 'POST /api/desktop/quit', 'POST /api/desktop/open', 'GET /api/users', 'POST /api/users', 'PUT /api/users/:id', 'DELETE /api/users/:id', 'PUT /api/profiles/:id/owner',
  'GET /api/place-reports', 'PUT /api/place-reports/:id',
  'GET /api/transit/feeds', 'GET /api/transit/catalog', 'PUT /api/transit/feeds', 'POST /api/transit/feeds/refresh', 'DELETE /api/transit/feeds',
  'GET /api/household-ai', 'PUT /api/household-ai', 'DELETE /api/household-ai/:provider', 'PUT /api/household-ai/profiles/:profileId',
]);

/**
 * The route a request reaches, as its method and pattern ("PUT /api/users/:id"), undefined when it reaches none (the
 * page's fallback). Never the address as written: the router decodes it (/%61pi/… is /api/…), takes an absolute
 * http://host/api/… and cuts at #, so a check on the raw address would miss what it reaches.
 */
function routeKey(req: FastifyRequest): string | undefined {
  const pattern = req.routeOptions.url;
  return pattern === undefined ? undefined : `${req.method === 'HEAD' ? 'GET' : req.method} ${pattern}`;
}

/** The household's gate: a reply when the request stops here, undefined when it goes on */
function householdGate(req: FastifyRequest, reply: FastifyReply, publicFile: boolean) {
  // Another device without a household password set: nothing at all, as without sign-in
  if (!fromThisComputer(req) && !config.uiPassword && !publicFile) {
    return reply.code(403).send({ error: noPasswordText(req) });
  }
  // The page and its files (the static files' /* and the fallback) hold the sign-in screen: nothing personal is in them
  const key = routeKey(req);
  if (key === undefined || !key.split(' ')[1]!.startsWith('/api/') || OPEN_ROUTES.has(key)) return undefined;
  const user = signedIn(req, reply);
  if (!user) return reply.code(401).send({ error: 'Chi sei? Entra di nuovo in Job Radar', signIn: true });
  req.person = user;
  if (ADMIN_ROUTES.has(key) && user.role !== 'admin') {
    return reply.code(403).send({ error: 'Solo chi gestisce Job Radar può farlo' });
  }
  return undefined;
}

// ---- hook ------------------------------------------------------------------

export async function accessHook(req: FastifyRequest, reply: FastifyReply) {
  if (!hostAllowed(req.headers.host)) {
    return reply.code(421).send({ error: 'Host non consentito.' });
  }

  const local = localSignIn(req);
  if (local) return reply.header('Set-Cookie', local.cookie).header('Cache-Control', 'no-store').redirect(local.to, 303);

  const publicFile = (req.method === 'GET' || req.method === 'HEAD') && PUBLIC_FILES.has(req.url.split('?')[0]!);
  if (config.authMode === 'household') {
    const stopped = householdGate(req, reply, publicFile);
    if (stopped) return stopped;
  } else if (!fromThisComputer(req) && !publicFile) {
    // No password set: asking for one would only loop (and count as wrong guesses)
    if (!config.uiPassword) return reply.code(403).send({ error: noPasswordText(req) });
    // The same lockout as the household's sign-in: by address, through a proxy, and from other devices together
    const locked = guessLock(req);
    if (locked) return tooManyGuesses(reply, locked);
    if (!passwordOk(req.headers.authorization)) {
      // A first request without credentials is normal (the browser then asks): only wrong ones count
      if (req.headers.authorization) wrongGuess(req);
      reply.header('WWW-Authenticate', 'Basic realm="Job Radar", charset="UTF-8"');
      return reply.code(401).send({ error: 'Password richiesta.' });
    }
    rightGuess(req);
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const origin = req.headers.origin;
    if (origin !== undefined && !originAllowed(origin)) {
      return reply.code(403).send({ error: 'Origine non consentita.' });
    }
    const hasBody = Number(req.headers['content-length'] ?? 0) > 0 || req.headers['transfer-encoding'] !== undefined;
    const type = (req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    if (hasBody && type !== 'application/json') {
      return reply.code(415).send({ error: 'Serve un corpo JSON.' });
    }
  }
}
