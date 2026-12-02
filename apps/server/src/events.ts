import type { ServerResponse } from 'node:http';
import type { ServerEvent, ServerEvents, ServerMessage } from '../../../shared/api.ts';

// Server-Sent Events: the web UI listens on /api/events and refreshes live. The events and their data are
// listed in shared/api.ts (ServerEvents).

const clients = new Set<ServerResponse>();

/** A new listener; `hello` is sent to it first (what the page needs before any change happens) */
export function addClient(res: ServerResponse, hello?: ServerMessage): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.write(': connected\n\n');
  if (hello) res.write(`event: ${hello.type}\ndata: ${JSON.stringify(hello.data)}\n\n`);
  clients.add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
  res.on('close', () => {
    clearInterval(ping);
    clients.delete(res);
  });
}

/** What an event may be given: where its data may be null, undefined too (a job that is gone) */
type Outgoing<T> = null extends T ? T | undefined : T;

/** Tell every open page; undefined is sent as null */
export function broadcast<K extends ServerEvent>(type: K, data: Outgoing<ServerEvents[K]>): void {
  const payload = `event: ${type}\ndata: ${JSON.stringify(data ?? null)}\n\n`;
  for (const res of clients) res.write(payload);
}
