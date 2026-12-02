import { timingSafeEqual } from 'node:crypto';
import { hostname, networkInterfaces } from 'node:os';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from './config.ts';

// Who may talk to the server.
// - Host header: only names this machine answers to. Blocks DNS rebinding (a web page
//   whose domain suddenly resolves to 127.0.0.1 would send its own name as Host).
// - Writes (POST/PUT/PATCH/DELETE): JSON body only and, when the browser says where the
//   request comes from (Origin), it must be this app. Blocks cross-site forms and fetches.
// - This machine (loopback) needs no password; other devices use HTTP Basic auth, with a
//   per-IP lockout after repeated wrong passwords.
// - A reverse proxy on this machine (Tailscale serve for HTTPS, nginx…) makes requests come from
//   loopback: those carrying a proxy's headers count as another device and need the password.
//   There is no trustProxy: the forwarded address only keys the lockout of proxied requests.

const VITE_DEV_PORT = 5173;
const LOOPBACK_NAMES = ['127.0.0.1', 'localhost', '[::1]'];

export const isLoopback = (ip: string) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

/** Headers a reverse proxy adds: the request came from another device, through this machine */
const PROXY_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip', 'tailscale-user-login'];
const viaProxy = (req: FastifyRequest) => PROXY_HEADERS.some((h) => req.headers[h] !== undefined);

/**
 * Files a phone fetches to install the app, without sending the password: name and icons only, nothing
 * personal. Everything else (the page itself included) still needs it from another device.
 */
const PUBLIC_FILES = new Set(['/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png']);

/** Who a wrong-password lockout applies to: the device, or for a proxied request the address the proxy gives */
function clientKey(req: FastifyRequest): string {
  if (!isLoopback(req.ip) || !viaProxy(req)) return req.ip;
  const forwarded = String(req.headers['x-forwarded-for'] ?? req.headers['x-real-ip'] ?? '').split(',')[0]!.trim();
  return `proxy:${forwarded || 'unknown'}`;
}

function computeAllowedHosts(): Set<string> {
  const port = config.port;
  const names = new Set<string>();
  for (const name of LOOPBACK_NAMES) {
    names.add(`${name}:${port}`);
    names.add(`${name}:${VITE_DEV_PORT}`); // `npm run dev:web` (Vite proxy keeps the browser's Host)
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

function passwordOk(header: string | undefined): boolean {
  if (!header?.startsWith('Basic ') || !config.uiPassword) return false;
  const decoded = Buffer.from(header.slice(6), 'base64').toString();
  const given = Buffer.from(decoded.slice(decoded.indexOf(':') + 1));
  const expected = Buffer.from(config.uiPassword);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// ---- wrong-password lockout -------------------------------------------------

const MAX_FAILURES = 5;
const WINDOW_MS = 10 * 60_000;
const LOCK_MS = 10 * 60_000;
const failures = new Map<string, { count: number; since: number; lockedUntil: number }>();

function lockedUntil(ip: string): number {
  const f = failures.get(ip);
  return f && f.lockedUntil > Date.now() ? f.lockedUntil : 0;
}

function recordFailure(ip: string): void {
  const t = Date.now();
  if (failures.size > 1000) {
    for (const [k, v] of failures) if (v.lockedUntil < t && t - v.since > WINDOW_MS) failures.delete(k);
  }
  let f = failures.get(ip);
  if (!f || t - f.since > WINDOW_MS) f = { count: 0, since: t, lockedUntil: 0 };
  f.count++;
  if (f.count >= MAX_FAILURES) f.lockedUntil = t + LOCK_MS;
  failures.set(ip, f);
}

// ---- hook ------------------------------------------------------------------

export async function accessHook(req: FastifyRequest, reply: FastifyReply) {
  if (!hostAllowed(req.headers.host)) {
    return reply.code(421).send({ error: 'host non consentito' });
  }

  const publicFile = (req.method === 'GET' || req.method === 'HEAD') && PUBLIC_FILES.has(req.url.split('?')[0]!);
  if ((!isLoopback(req.ip) || viaProxy(req)) && !publicFile) {
    const who = clientKey(req);
    const locked = lockedUntil(who);
    if (locked) {
      reply.header('Retry-After', String(Math.ceil((locked - Date.now()) / 1000)));
      return reply.code(429).send({ error: 'troppi tentativi, riprova più tardi' });
    }
    if (!passwordOk(req.headers.authorization)) {
      // A first request without credentials is normal (the browser then asks): only wrong ones count
      if (req.headers.authorization) recordFailure(who);
      reply.header('WWW-Authenticate', 'Basic realm="Job Radar", charset="UTF-8"');
      return reply.code(401).send({ error: 'password richiesta' });
    }
    failures.delete(who);
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const origin = req.headers.origin;
    if (origin !== undefined && !originAllowed(origin)) {
      return reply.code(403).send({ error: 'origine non consentita' });
    }
    const hasBody = Number(req.headers['content-length'] ?? 0) > 0 || req.headers['transfer-encoding'] !== undefined;
    const type = (req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    if (hasBody && type !== 'application/json') {
      return reply.code(415).send({ error: 'serve un corpo JSON' });
    }
  }
}
