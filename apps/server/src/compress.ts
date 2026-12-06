import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import type { FastifyReply, FastifyRequest } from 'fastify';

// The API's answers compressed for the browsers that accept it (#169): the list of postings is the biggest, sent
// again after every search, and a phone on mobile data or through Tailscale feels it. With Node's own zlib, no
// new dependency. Brotli at a light setting (quality 4: fast, and still smaller than gzip), else gzip.

const brotli = promisify(brotliCompress);
const gz = promisify(gzip);
const BROTLI = { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } };

/** Smaller answers go as they are: compressing them saves nothing worth the time */
export const MIN_COMPRESS_BYTES = 1024;

export type Encoding = 'br' | 'gzip';

/** The encoding to use from what the browser accepts (Accept-Encoding, with its q values): br, else gzip, else none */
export function encodingFor(accept: string | undefined): Encoding | null {
  const weight = new Map<string, number>();
  for (const part of (accept ?? '').toLowerCase().split(',')) {
    const [name = '', ...params] = part.split(';').map((p) => p.trim());
    if (!name) continue;
    const q = params.map((p) => /^q=([\d.]+)$/.exec(p)?.[1]).find((v) => v !== undefined);
    weight.set(name, q === undefined ? 1 : Number(q));
  }
  const accepted = (name: string) => (weight.get(name) ?? weight.get('*') ?? 0) > 0;
  if (accepted('br')) return 'br';
  if (accepted('gzip')) return 'gzip';
  return null;
}

/**
 * Fastify's onSend for the API: an answer of at least MIN_COMPRESS_BYTES, already in memory (not a file or the live
 * events, which are streams), goes compressed when the browser accepts it
 */
export async function compressApi(req: FastifyRequest, reply: FastifyReply, payload: unknown): Promise<unknown> {
  if (!req.url.startsWith('/api/') || reply.getHeader('content-encoding') !== undefined) return payload;
  if (typeof payload !== 'string' && !Buffer.isBuffer(payload)) return payload;
  reply.header('Vary', 'Accept-Encoding');
  const encoding = encodingFor(req.headers['accept-encoding']);
  if (!encoding || Buffer.byteLength(payload) < MIN_COMPRESS_BYTES) return payload;
  const body = encoding === 'br' ? await brotli(payload, BROTLI) : await gz(payload);
  reply.header('Content-Encoding', encoding);
  reply.removeHeader('content-length');
  return body;
}
