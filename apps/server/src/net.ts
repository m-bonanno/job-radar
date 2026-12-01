import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

// Fetching pages named by untrusted text (a posting's link or contact email, a link added by hand):
// only public http(s) addresses on the standard ports, every redirect checked again, at most a few
// MB read. A posting can't make the server call the home network, the router, the local AI server or
// Job Radar itself. (The address is checked when resolved; a DNS answer that changes between the
// check and the request is not covered, which would need a custom resolver in fetch.)

const MAX_REDIRECTS = 5;

export class BlockedUrlError extends Error {}

/** Private, loopback, link-local, carrier-grade NAT, multicast and reserved addresses */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a = 0, b = 0] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 192 && b === 0)
      || (a === 198 && (b === 18 || b === 19));
  }
  const v6 = ip.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
  if (mapped) return isPrivateAddress(mapped[1]!);
  return v6 === '::' || v6 === '::1' || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || v6.startsWith('ff');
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
