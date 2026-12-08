import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { AppNotification, NotificationList } from '../../../shared/types.ts';
import { bellBadge, bellLabel, emptyText, notificationGo, rowNote } from '../src/lib/notifications.ts';

// The bell in the header (#262): where a row leads, the number on it, and the words around the list
register('./tsx-loader.ts', import.meta.url);

const NOW = Date.parse('2026-12-07T12:00:00Z');
const row = (n: Partial<AppNotification>): AppNotification => ({
  id: 1, kind: 'postings', profileId: 'ana', text: '3 annunci nuovi da 80 in su', jobId: null,
  at: new Date(NOW - 2 * 3_600_000).toISOString(), read: false, ended: false, ...n,
});

describe('the bell', () => {
  it('leads each row to its page: the profile\'s list, or Stato for whoever manages Job Radar', () => {
    assert.deepEqual(notificationGo(row({})), { profileId: 'ana', view: 'inbox' });
    assert.deepEqual(notificationGo(row({ kind: 'follow-up', jobId: 'j1' })), { profileId: 'ana', view: 'applied' });
    assert.deepEqual(notificationGo(row({ kind: 'update', profileId: null })), { tab: 'status', section: 'aggiornamenti' });
    assert.deepEqual(notificationGo(row({ kind: 'problem', profileId: null })), { tab: 'status' });
  });

  it('says how many are unread in its name, and on it up to «9+»', () => {
    assert.equal(bellLabel(0), 'Notifiche');
    assert.equal(bellLabel(3), 'Notifiche, 3 da leggere');
    assert.equal(bellBadge({ items: [], unread: 0 }), '');
    assert.equal(bellBadge({ items: [], unread: 12 }), '9+');
  });

  it('says when, for whom when there are several profiles, and that a problem is over', () => {
    const profiles = [{ id: 'ana', name: 'Ana' }, { id: 'bea', name: 'Bea' }];
    assert.equal(rowNote(row({}), [profiles[0]!], NOW), '2 h fa');
    assert.equal(rowNote(row({}), profiles, NOW), '2 h fa · per Ana');
    assert.equal(rowNote(row({ kind: 'problem', profileId: null, ended: true }), profiles, NOW), '2 h fa · risolto');
  });

  it('tells what it will list when empty, the versions and problems only to whoever manages Job Radar', () => {
    assert.match(emptyText(false), /annunci nuovi più adatti e i promemoria delle candidature\.$/);
    assert.match(emptyText(true), /le versioni nuove di Job Radar e i problemi\.$/);
  });

  it('shows the count on the bell, hidden from screen readers, which hear it in the name', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { NotificationsBell } = await import('../src/components/NotificationsBell.tsx');
    const html = (list: NotificationList) => load(renderToStaticMarkup(createElement(NotificationsBell, {
      list, profiles: [], manage: true, onRead: async () => undefined, onGo: () => undefined,
      system: { on: false, usable: true, note: '', turn: () => undefined },
    })));
    let $ = html({ items: [row({})], unread: 1 });
    assert.equal($('button').attr('aria-label'), 'Notifiche, 1 da leggere');
    assert.equal($('.bell-count[aria-hidden="true"]').text(), '1');
    $ = html({ items: [], unread: 0 });
    assert.equal($('.bell-count').length, 0);
  });
});
