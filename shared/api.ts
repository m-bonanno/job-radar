import type { Activity, Match } from './types.ts';

// The server's live updates (/api/events, Server-Sent Events): each event's name and its data. The server sends
// them with broadcast() (apps/server/src/events.ts), the web listens with onServerEvent() (hooks/useLiveData.ts).

export interface ServerEvents {
  /** One job of a profile changed (null: it is gone) */
  match: Match | null;
  /** New or changed jobs: the list is loaded again, for this profile only, or for any without an id */
  jobs: { profileId?: string };
  /** The background work, for the strip under the header; also the first message on a new connection */
  activity: Activity;
  /** Something «Stato» shows changed: the AI's queue size when given, else the status is loaded again */
  status: { pending?: number };
}

export type ServerEvent = keyof ServerEvents;

/** One event as it is sent */
export type ServerMessage = { [K in ServerEvent]: { type: K; data: ServerEvents[K] } }[ServerEvent];

/** Listen to one of the server's events, with its data parsed and typed (an EventSource, in the browser) */
export function onServerEvent<K extends ServerEvent>(
  source: { addEventListener(type: string, listener: (e: { data: string }) => void): void },
  type: K,
  listener: (data: ServerEvents[K]) => void,
): void {
  source.addEventListener(type, (e) => listener(JSON.parse(e.data) as ServerEvents[K]));
}
