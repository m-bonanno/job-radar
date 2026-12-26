import assert from 'node:assert/strict';
import type { ServerResponse } from 'node:http';
import { describe, it } from 'node:test';
import { onServerEvent } from '../../../shared/api.ts';
import { addClient, broadcast } from '../src/events.ts';
import { createProfile, saveProfile } from '../src/profiles.ts';

// The live updates as the page receives them: what broadcast() writes, and what onServerEvent() hands on

/** An open page: what the server wrote to it, and how to close it */
function page() {
  const written: string[] = [];
  let close = () => {};
  const res = {
    writeHead: () => res,
    write: (chunk: string) => written.push(chunk),
    on: (event: string, fn: () => void) => {
      if (event === 'close') close = fn;
      return res;
    },
  };
  addClient(res as unknown as ServerResponse, { type: 'jobs', data: {} });
  return { written, close: () => close() };
}

describe('the live updates', () => {
  it('send each event with its data as JSON, and a job that is gone as null', () => {
    const p = page();
    broadcast('status', { pending: 3 });
    broadcast('match', undefined);
    assert.deepEqual(p.written.slice(1), ['event: jobs\ndata: {}\n\n', 'event: status\ndata: {"pending":3}\n\n', 'event: match\ndata: null\n\n']);
    p.close();
    broadcast('jobs', {});
    assert.equal(p.written.length, 4);
  });

  it('tell every open page of a profile saved from another one', () => {
    const profile = createProfile({ name: 'Alex', town: 'Rho', queries: ['segreteria'] });
    assert.ok(typeof profile !== 'string', String(profile));
    const p = page();
    saveProfile({ ...profile, notes: 'Altre note' });
    p.close();
    assert.equal(p.written.at(-1), `event: profile\ndata: {"profileId":"${profile.id}"}\n\n`);
  });

  it('reach the page parsed and typed', () => {
    const listeners = new Map<string, (e: { data: string }) => void>();
    const source = { addEventListener: (type: string, fn: (e: { data: string }) => void) => void listeners.set(type, fn) };
    const got: unknown[] = [];
    onServerEvent(source, 'status', (s) => got.push(s.pending));
    onServerEvent(source, 'match', (m) => got.push(m));
    listeners.get('status')!({ data: '{"pending":3}' });
    listeners.get('match')!({ data: 'null' });
    assert.deepEqual(got, [3, null]);
  });
});
