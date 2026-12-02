import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

// Fetching pages named by untrusted text (a posting's link or contact email, a link added by hand):
// only public http(s) addresses on the standard ports, every redirect checked again, at most a few
// MB read. A posting can't make the server call the home network, the router, the local AI server or
// Job Radar itself. (The address is checked when resolved; a DNS answer that changes between the
// check and the request is not covered, which would need a custom resolver in fetch.)

const MAX_REDIRECTS = 5;

export class BlockedUrlError extends Error {}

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
}

/** GET a public page, following redirects only to public addresses; `res.url` is the final address */
export async function safeFetch(raw: string, init: SafeFetchInit = {}): Promise<Response> {
  const signal = AbortSignal.timeout(init.timeoutMs ?? 15_000);
  let url = await checkPublicUrl(raw);
  for (let hop = 0; ; hop++) {
    const res = await fetch(url, { headers: init.headers, redirect: 'manual', signal });
    const location = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !location) {
      // fetch with redirect: 'manual' keeps the requested URL: expose the final one
      Object.defineProperty(res, 'url', { value: url.href });
      return res;
    }
    await res.body?.cancel();
    if (hop >= MAX_REDIRECTS) throw new BlockedUrlError('troppi reindirizzamenti');
    url = await checkPublicUrl(new URL(location, url).href);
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
