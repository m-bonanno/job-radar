import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { config, ROOT } from '../src/config.ts';

describe('tests run on scratch folders', () => {
  it('never opens the real database, profiles or keys', () => {
    assert.notEqual(config.dataDir, resolve(ROOT, 'data'));
    assert.notEqual(config.privateDir, resolve(ROOT, 'private'));
    assert.equal(process.env.NODE_ENV, 'test');
  });
});
