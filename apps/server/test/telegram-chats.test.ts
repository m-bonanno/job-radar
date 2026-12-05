import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

// The settings live in the database: a scratch folder, never the real one
process.env.DATA_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
const { setSetting } = await import('../src/db.ts');
const { appSettings, updateSettings } = await import('../src/settings.ts');
const { remember, seenChats } = await import('../src/bot.ts');
const { visibleChats } = await import('../src/tenancy.ts');

describe('chats the bot has seen', () => {
  it('mark the one set in Impostazioni, so the UI names it by its title', () => {
    setSetting('telegram:seenChats', JSON.stringify([
      { id: '-1001234567890', title: 'Lavoro ufficio', type: 'channel' },
      { id: '-1009876543210', title: 'Lavoro negozi', type: 'channel' },
    ]));
    assert.deepEqual(seenChats().map((c) => c.current), [false, false]);
    assert.equal(updateSettings({ telegramChatId: '-1009876543210' }), undefined);
    assert.deepEqual(seenChats().filter((c) => c.current).map((c) => c.title), ['Lavoro negozi']);
  });

  it('include private chats with the bot, for «Avvisi tecnici a», marked apart from the channel', () => {
    remember({ id: 123456789, type: 'private', first_name: 'Alex', username: 'alex_r' });
    remember({ id: 987654321, type: 'private', username: 'sam_b' });
    remember({ id: 5, type: 'bot' } as never);
    const found = seenChats();
    assert.deepEqual(found.slice(0, 2).map((c) => [c.title, c.type]), [['@sam_b', 'private'], ['Alex', 'private']]);
    assert.equal(found.length, 4);

    assert.equal(updateSettings({ telegramWarnChatId: '123456789' }), undefined);
    assert.deepEqual(seenChats().filter((c) => c.warnings).map((c) => c.title), ['Alex']);
    assert.deepEqual(seenChats().filter((c) => c.current).map((c) => c.title), ['Lavoro negozi']);
  });

  it('keep the chat for technical warnings out of the settings sent to the browser', () => {
    const view = appSettings(1, { used: 0, monthly: 900, week: 0, weekly: 200 });
    assert.equal(view.telegram.warnChatId, 'app');
    assert.doesNotMatch(JSON.stringify(view), /123456789/);
    assert.match(updateSettings({ telegramWarnChatId: 'la mia chat' })!, /non sembra valido/);
    assert.equal(updateSettings({ telegramWarnChatId: '' }), undefined);
    assert.equal(appSettings(1, { used: 0, monthly: 900, week: 0, weekly: 200 }).telegram.warnChatId, null);
  });
});

describe('the chats a person may see (household)', () => {
  const chats = [
    { id: '-100111', title: 'Lavoro ufficio', type: 'channel', current: true, warnings: false },
    { id: '-100222', title: 'Famiglia', type: 'group', current: false, warnings: false },
    { id: '111', title: 'Alex', type: 'private', current: false, warnings: true },
    { id: '222', title: '@sam_b', type: 'private', current: false, warnings: false },
  ];
  const person = (role: 'admin' | 'member') => ({ id: 'u1', name: 'Sam Prova', role, hasPin: false }) as never;
  const ownProfile = (chatId?: string) => ({ id: 'p1', notify: { telegram: true, minScore: 60, ...(chatId && { chatId }) } }) as never;

  it('a member: the channels and groups, and only the private chat linked to their own profile', () => {
    assert.deepEqual(visibleChats(person('member'), chats, [ownProfile('222')]).map((c) => c.title), ['Lavoro ufficio', 'Famiglia', '@sam_b']);
    assert.deepEqual(visibleChats(person('member'), chats, [ownProfile()]).map((c) => c.title), ['Lavoro ufficio', 'Famiglia']);
  });

  it('an admin, or nobody signed in: every chat (the one for technical warnings included)', () => {
    assert.equal(visibleChats(person('admin'), chats, []).length, 4);
    assert.equal(visibleChats(undefined, chats, []).length, 4);
  });
});
