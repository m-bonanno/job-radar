import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { AppNotification, NotificationList } from '../../../shared/types.ts';
import {
  freshRows, latestAt, readPref, SYSTEM_MAX, systemMessages, systemNote, systemSupport, writePref,
} from '../src/lib/systemNotifications.ts';

// «Notifiche sul computer» (#262): which of the bell's rows become the system's notifications, and the words around
// the switch

const row = (n: Partial<AppNotification>): AppNotification => ({
  id: 1, kind: 'postings', profileId: 'ana', text: '3 annunci nuovi da 80 in su', jobId: null,
  at: '2026-12-07T10:00:00.000Z', read: false, ended: false, ...n,
});
const list = (items: AppNotification[]): NotificationList => ({ items, unread: items.filter((n) => !n.read).length });

describe('notifications on the computer', () => {
  it('work only where the browser allows them: a secure address with the API', () => {
    assert.equal(systemSupport({ isSecureContext: true, Notification: function Notification() {} }), 'ok');
    assert.equal(systemSupport({ isSecureContext: false, Notification: function Notification() {} }), 'insecure');
    assert.equal(systemSupport({ isSecureContext: true }), 'missing');
  });

  it('tell only the unread rows newer than the last told, newest first, not a problem that is over', () => {
    const since = '2026-12-07T09:00:00.000Z';
    const l = list([
      row({ id: 1, at: '2026-12-07T08:00:00.000Z' }),
      row({ id: 2, at: '2026-12-07T09:30:00.000Z' }),
      row({ id: 3, at: '2026-12-07T10:00:00.000Z', kind: 'follow-up' }),
      row({ id: 4, at: '2026-12-07T10:30:00.000Z', read: true }),
      row({ id: 5, at: '2026-12-07T11:00:00.000Z', kind: 'problem', profileId: null, ended: true }),
    ]);
    assert.deepEqual(freshRows(l, since).map((n) => n.id), [3, 2]);
    // The newest moment of all, read and ended ones too, so they aren't looked at again
    assert.equal(latestAt(l, since), '2026-12-07T11:00:00.000Z');
    assert.equal(latestAt(list([]), since), since);
  });

  it('name the profile when the person sees several, and lead a click where the bell does', () => {
    const profiles = [{ id: 'ana', name: 'Ana' }, { id: 'bea', name: 'Bea' }];
    const [one] = systemMessages([row({ id: 7 })], profiles);
    assert.deepEqual(one, { tag: 'job-radar-7', body: '3 annunci nuovi da 80 in su (per Ana)', go: { profileId: 'ana', view: 'inbox' } });
    assert.equal(systemMessages([row({})], [profiles[0]!])[0]!.body, '3 annunci nuovi da 80 in su');
  });

  it(`show at most ${SYSTEM_MAX} at once, the last saying how many more are in the bell`, () => {
    const rows = [1, 2, 3, 4, 5].map((id) => row({ id }));
    const shown = systemMessages(rows, []);
    assert.equal(shown.length, SYSTEM_MAX);
    assert.deepEqual(shown.at(-1), { tag: 'job-radar-more', body: 'E altre 3 novità: sono nella campanella.' });
    assert.equal(systemMessages(rows.slice(0, 3), []).length, 3);
  });

  it('say why they can\'t work here, and what they do in the app and in a browser', () => {
    assert.match(systemNote('insecure', null, false), /Da questo indirizzo il browser non le permette/);
    assert.match(systemNote('missing', null, false), /Telegram/);
    assert.match(systemNote('ok', 'failed', false), /Telegram/);
    assert.match(systemNote('ok', 'denied', false), /bloccate/);
    assert.match(systemNote('ok', null, true), /pure con la finestra chiusa/);
    assert.match(systemNote('ok', null, false), /Solo in questo browser/);
  });

  describe('the choice, kept on this device', () => {
    let store: Map<string, string>;
    beforeEach(() => {
      store = new Map();
      (globalThis as { localStorage?: unknown }).localStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      };
    });
    afterEach(() => {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    });

    it('is off until turned on, then remembers the last told; off forgets it', () => {
      assert.deepEqual(readPref(), { on: false, since: '' });
      writePref({ on: true, since: '2026-12-07T10:00:00.000Z' });
      assert.deepEqual(readPref(), { on: true, since: '2026-12-07T10:00:00.000Z' });
      writePref({ on: false, since: '' });
      assert.equal(store.size, 0);
      store.set('job-radar:system-notifications', 'not json');
      assert.deepEqual(readPref(), { on: false, since: '' });
    });
  });
});
