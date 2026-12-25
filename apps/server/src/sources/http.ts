import { localTime } from '../time.ts';
export const BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, url: string) {
    super(`HTTP ${status} from ${new URL(url).host}`);
    this.status = status;
  }
}

/** The source asked us to back off (or we hold back ourselves): try again after `until` (ms epoch) */
export class SourcePausedError extends Error {
  readonly until: number;
  /** Short Italian explanation for the status page */
  readonly ui: string;
  constructor(until: number, why = 'rate limited') {
    const at = localTime(until);
    super(`${why}, paused until ${at}`);
    this.until = until;
    this.ui = why === 'detail limit'
      ? `Limite orario di descrizioni raggiunto: riprendo alle ${at}.`
      : why === 'daily limit'
        ? `Limite giornaliero di ricerche raggiunto: riprendo domani alle ${at}.`
        : `Il sito ha chiesto di rallentare: in pausa fino alle ${at}.`;
  }
}

export async function fetchText(url: string, init: RequestInit = {}): Promise<string> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new HttpError(res.status, url);
  return res.text();
}

export async function fetchJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  return JSON.parse(await fetchText(url, init)) as T;
}

/**
 * Spaces calls to a host: each call waits until at least `minMs` (+ random jitter)
 * has passed since the previous one.
 */
export function throttle(minMs: number, jitterMs = 0): () => Promise<void> {
  let next = 0;
  return async () => {
    const wait = next - Date.now();
    next = Math.max(Date.now(), next) + minMs + Math.random() * jitterMs;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  };
}

/** The few entities job APIs actually send */
const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'" };

/**
 * Strip HTML tags and decode those entities, in one pass ("&amp;lt;" is the text "&lt;"). The result is plain text:
 * the page shows it as text and Telegram's messages escape it (`esc` in messages.ts)
 */
export function stripHtml(html: string | undefined): string | undefined {
  if (!html) return undefined;
  const lines = html.replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n');
  // No tag ends after the last «>»
  const end = lines.lastIndexOf('>') + 1;
  return (lines.slice(0, end).replace(/<[^>]+>/g, '') + lines.slice(end))
    .replace(/&(nbsp|amp|lt|gt|quot|#39|#x27);/g, (_, name: string) => ENTITIES[name]!)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}
