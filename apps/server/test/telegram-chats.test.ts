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
