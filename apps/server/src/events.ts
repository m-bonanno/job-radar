import type { ServerResponse } from 'node:http';

// Server-Sent Events: the web UI listens on /api/events and refreshes live.

const clients = new Set<ServerResponse>();

/** A new listener; `hello` is sent to it first (what the page needs before any change happens) */
export function addClient(res: ServerResponse, hello?: { type: string; data: unknown }): void {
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

export function broadcast(type: string, data: unknown): void {
  const payload = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(payload);
}
