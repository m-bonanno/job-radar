import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// @ts-expect-error: a plain JavaScript script, without types
import { findProblems } from '../../../scripts/check-safety.mjs';

const check = (files: { path: string; text: string | null }[], personal: string[] = []) => findProblems(files, personal) as string[];

describe('safety check before a commit', () => {
  it('refuses private folders, .env files, databases and models', () => {
    for (const path of ['private/profiles/x.json', 'data/job-radar.db', '.env', 'apps/server/.env.local', 'x.sqlite', 'models/m.gguf']) {
      assert.ok(check([{ path, text: '' }]).length >= 1, path);
    }
    assert.deepEqual(check([{ path: '.env.example', text: 'TELEGRAM_BOT_TOKEN=\n# comment' }]), []);
  });

  it('refuses keys and tokens in the text', () => {
    assert.equal(check([{ path: 'a.ts', text: `const t = '123456789:${'A'.repeat(35)}'` }]).length, 1);
    assert.equal(check([{ path: 'a.md', text: '-----BEGIN OPENSSH PRIVATE KEY-----' }]).length, 1);
    assert.equal(check([{ path: 'x.env.sample', text: 'BRAVE_API_KEY=abcdef123456' }]).length, 1);
    assert.deepEqual(check([{ path: 'a.ts', text: 'const port = 4317;' }]), []);
  });

  it("refuses a profile's personal data, as a whole word, except the owner's name in the licence", () => {
    const personal = ['Maria Rossi', 'Rossi', 'Via Garibaldi'];
    assert.equal(check([{ path: 'test/x.ts', text: 'name: "Maria Rossi"' }], personal).length, 1);
    assert.equal(check([{ path: 'README.md', text: 'abito in via garibaldi 3' }], personal).length, 1);
    assert.deepEqual(check([{ path: 'a.ts', text: 'const rossiccio = 1' }], personal), []);
    assert.deepEqual(check([{ path: 'LICENSE', text: 'Copyright Maria Rossi' }], personal), []);
  });
});
