import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { type IncomingMessage, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { pipeline, Readable } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { type CheerioAPI, load } from 'cheerio';

// Fetching pages named by untrusted text (a posting's link or contact email, a link added by hand):
// only public http(s) addresses on the standard ports, every redirect checked again, at most a few
// MB read. A posting can't make the server call the home network, the router, the local AI server or
// Job Radar itself. The address is checked again when the connection is opened, on the very answer
// it connects to, so a name that resolves to a public address first and a private one a moment
// later (DNS rebinding) is refused too.

const MAX_REDIRECTS = 5;

/** Elements one inside the other: a browser itself stops at 512 */
const MAX_DEPTH = 2000;
/** Elements side by side in one parent: a long page has a few thousand */
const MAX_ROW = 50_000;

export class BlockedUrlError extends Error {}

/** A host the caller refused (SafeFetchInit.refuse), the first address or a redirect's: nothing was asked of it */
export class RefusedHostError extends Error {}

/**
 * Addresses a page from a posting may never make us call: private, loopback, link-local, carrier-grade NAT,
 * benchmarking, multicast and reserved ranges, and the IPv6 forms that reach them (IPv4-compatible, NAT64,
 * 6to4). IPv4-mapped IPv6 addresses (::ffff:7f00:1) are checked against the IPv4 ranges by BlockList itself.
 */
const BLOCKED = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) BLOCKED.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001:db8::', 32], ['2002::', 16],
  ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) BLOCKED.addSubnet(net, prefix, 'ipv6');

/** Whether an address is one we never call (anything that isn't an IP address counts as blocked) */
export function isPrivateAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 0) return true;
  return BLOCKED.check(ip, family === 6 ? 'ipv6' : 'ipv4');
}

/** This computer and the home network: no other private range, some of which other people's machines answer in */
const HOME = new BlockList();
for (const [net, prefix] of [['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) HOME.addSubnet(net, prefix, 'ipv4');
HOME.addAddress('::1', 'ipv6');
HOME.addSubnet('fc00::', 7, 'ipv6');

/**
 * Whether an address stays at home, told from how it is written, without asking the DNS: LLM_BASE_URL may also be a server
 * on the internet. A name without a dot is this computer (`localhost`) or a Docker service (`llm`)
 */
export function isHomeUrl(raw: string): boolean {
  if (!URL.canParse(raw)) return false;
  const host = new URL(raw).hostname.replace(/^\[|\]$/g, '');
  const family = isIP(host);
  if (family) return HOME.check(host, family === 6 ? 'ipv6' : 'ipv4');
  return host === 'host.docker.internal' || (host !== '' && !host.includes('.'));
}

/** Throws BlockedUrlError unless the URL is http(s) on a standard port and resolves to public addresses only */
export async function checkPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BlockedUrlError('indirizzo non valido');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new BlockedUrlError('solo indirizzi http e https');
  if (url.port && url.port !== '80' && url.port !== '443') throw new BlockedUrlError('porta non consentita');
  if (url.username || url.password) throw new BlockedUrlError('indirizzo con credenziali');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
  if (!addresses.length || addresses.some(isPrivateAddress)) throw new BlockedUrlError('indirizzo della rete locale');
  return url;
}

export interface SafeFetchInit {
  headers?: Record<string, string>;
  timeoutMs?: number;
  /** Hosts never to ask (its name lower case, no final dot): checked before every request, redirects included */
  refuse?: (host: string) => boolean;
}

/** Resolves a name for a connection, refusing it when any answer is a private address */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { family: options.family, hints: options.hints, all: true, verbatim: true }, (err, answers) => {
    const list = answers as unknown as LookupAddress[];
    if (err) callback(err, '');
    else if (!list.length || list.some((a) => isPrivateAddress(a.address))) {
      callback(Object.assign(new BlockedUrlError('indirizzo della rete locale'), { code: 'EBLOCKED' }), '');
    } else if (options.all) callback(null, list);
    else callback(null, list[0].address, list[0].family);
  });
};

/** One GET over node:http(s), connecting only to the addresses publicLookup allows */
function get(url: URL, headers: Record<string, string> | undefined, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = send(url, {
      headers: { 'Accept-Encoding': 'gzip, deflate, br', ...headers }, lookup: publicLookup, signal,
    }, resolve);
    req.on('error', reject);
    req.end();
  });
}

/** A web Response over a node:http answer: headers, status, the body decompressed, `url` = the address read */
export function toResponse(msg: IncomingMessage, url: URL): Response {
  const headers = new Headers();
  for (const [name, value] of Object.entries(msg.headers)) {
    for (const one of Array.isArray(value) ? value : value === undefined ? [] : [value]) headers.append(name, one);
  }
  const status = msg.statusCode && msg.statusCode >= 200 && msg.statusCode <= 599 ? msg.statusCode : 502;
  const encoding = (headers.get('content-encoding') ?? '').trim().toLowerCase();
  const decoder = encoding === 'gzip' || encoding === 'x-gzip' ? createGunzip()
    : encoding === 'deflate' ? createInflate() : encoding === 'br' ? createBrotliDecompress() : undefined;
  let body: Readable | null = msg;
  if (decoder) {
    body = pipeline(msg, decoder, () => {});
    headers.delete('content-encoding');
    headers.delete('content-length');
  }
  if (status === 204 || status === 205 || status === 304) {
    msg.resume();
    body = null;
  }
  const res = new Response(body && (Readable.toWeb(body) as ReadableStream<Uint8Array>), { status, headers });
  Object.defineProperty(res, 'url', { value: url.href });
  return res;
}

/** The next address to ask: refused by the caller (before even its name is looked up), else checkPublicUrl's */
async function nextUrl(raw: string, refuse: SafeFetchInit['refuse']): Promise<URL> {
  const host = URL.canParse(raw) ? new URL(raw).hostname.replace(/\.$/, '') : '';
  if (host && refuse?.(host)) throw new RefusedHostError(host);
  return checkPublicUrl(raw);
}

/**
 * GET a public page, following redirects only to public addresses; `res.url` is the final address. `init.refuse`
 * is asked before every request, the first and each redirect's, so a refused host is never asked anything.
 */
export async function safeFetch(raw: string, init: SafeFetchInit = {}): Promise<Response> {
  const signal = AbortSignal.timeout(init.timeoutMs ?? 15_000);
  let url = await nextUrl(raw, init.refuse);
  for (let hop = 0; ; hop++) {
    const msg = await get(url, init.headers, signal);
    const location = msg.headers.location;
    const status = msg.statusCode ?? 0;
    if (status < 300 || status >= 400 || !location) return toResponse(msg, url);
    msg.destroy();
    if (hop >= MAX_REDIRECTS) throw new BlockedUrlError('troppi reindirizzamenti');
    url = await nextUrl(new URL(location, url).href, init.refuse);
  }
}

/** The body as text, at most `maxBytes` (the rest is not downloaded) */
export async function readCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    text += decoder.decode(value.subarray(0, Math.max(0, value.byteLength - Math.max(0, size - maxBytes))), { stream: true });
    if (size >= maxBytes) {
      await reader.cancel();
      break;
    }
  }
  return text + decoder.decode();
}

/**
 * A page's HTML, ready to be searched: only in the page reader's process, never in the server's own (pages.ts). One built
 * to keep it busy is refused at once: reading it is quick, but searching it takes a time that grows with the square of
 * its nesting, or of the elements in a row (48 s for 1 MB of nested ones).
 */
export function loadPage(html: string): CheerioAPI {
  const $ = load(html);
  let level = $.root()[0]!.children;
  let cost = level.length ** 2;
  for (let depth = 0; level.length; depth++) {
    if (depth > MAX_DEPTH || cost > MAX_ROW ** 2) throw new Error('page built to take too long to search');
    level = level.flatMap((node) => {
      const children = 'children' in node ? node.children : [];
      cost += children.length ** 2;
      return children;
    });
  }
  return $;
}
