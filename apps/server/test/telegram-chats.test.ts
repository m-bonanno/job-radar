import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

// The settings live in the database: a scratch folder, never the real one
process.env.DATA_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
const { setSetting } = await import('../src/db.ts');
const { updateSettings } = await import('../src/settings.ts');
const { seenChats } = await import('../src/bot.ts');

describe('channels the bot was added to', () => {
  it('mark the one set in Impostazioni, so the UI names it by its title', () => {
    setSetting('telegram:seenChats', JSON.stringify([
      { id: '-1001234567890', title: 'Lavoro ufficio', type: 'channel' },
      { id: '-1009876543210', title: 'Lavoro negozi', type: 'channel' },
    ]));
    assert.deepEqual(seenChats().map((c) => c.current), [false, false]);
    assert.equal(updateSettings({ telegramChatId: '-1009876543210' }), undefined);
    assert.deepEqual(seenChats().filter((c) => c.current).map((c) => c.title), ['Lavoro negozi']);
  });
});
