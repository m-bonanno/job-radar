import type { ServerResponse } from 'node:http';
import type { ServerEvent, ServerEvents, ServerMessage } from '../../../shared/api.ts';

// Server-Sent Events: the web UI listens on /api/events and refreshes live. The events and their data are
// listed in shared/api.ts (ServerEvents).

/**
 * Who a listener is for (AUTH_MODE=household: tenancy.ts): whether an event about a profile (undefined: about none)
 * may go to it, or 'gone' when its session ended and the stream closes. Without one, it gets every event.
 */
export type Audience = (profileId: string | undefined) => boolean | 'gone';

const clients = new Map<ServerResponse, Audience | undefined>();

/** A new listener; `hello` is sent to it first (what the page needs before any change happens) */
export function addClient(res: ServerResponse, hello?: ServerMessage, audience?: Audience): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.write(': connected\n\n');
  if (hello) res.write(`event: ${hello.type}\ndata: ${JSON.stringify(hello.data)}\n\n`);
  clients.set(res, audience);
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
  res.on('close', () => {
    clearInterval(ping);
    clients.delete(res);
  });
}

/** What an event may be given: where its data may be null, undefined too (a job that is gone) */
type Outgoing<T> = null extends T ? T | undefined : T;

/** The profile an event is about: a job of it, its list, its ratings, the profile itself (undefined: none) */
function aboutProfile(data: unknown): string | undefined {
  const id = data !== null && typeof data === 'object' ? (data as { profileId?: unknown }).profileId : undefined;
  return typeof id === 'string' ? id : undefined;
}

/** Tell every open page that may know (each person only about their own profiles); undefined is sent as null */
export function broadcast<K extends ServerEvent>(type: K, data: Outgoing<ServerEvents[K]>): void {
  const payload = `event: ${type}\ndata: ${JSON.stringify(data ?? null)}\n\n`;
  const profileId = aboutProfile(data);
  for (const [res, audience] of clients) {
    const may = audience ? audience(profileId) : true;
    if (may === 'gone') {
      clients.delete(res);
      res.end();
    } else if (may) {
      res.write(payload);
    }
  }
}
