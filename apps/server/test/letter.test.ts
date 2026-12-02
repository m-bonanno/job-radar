import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

process.env.DATA_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
const { letterStyle } = await import('../src/letter.ts');

describe('cover letter style', () => {
  it('takes the tone and length chosen on the page, and the defaults for anything else', () => {
    assert.deepEqual(letterStyle({ tone: 'warm', length: 'short' }), { tone: 'warm', length: 'short' });
    assert.deepEqual(letterStyle({ tone: 'rude', length: 'huge' }), { tone: 'formal', length: 'normal' });
    assert.deepEqual(letterStyle(undefined), { tone: 'formal', length: 'normal' });
  });
});
