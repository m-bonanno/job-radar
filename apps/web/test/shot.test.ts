import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readShot } from '../src/lib/shot.ts';

// The web UI's screenshot view (scripts/screenshots.sh): what the address asks for

describe('screenshot view', () => {
  it('is off for a normal address, whatever else it says', () => {
    assert.deepEqual(readShot(''), { static: false, theme: null });
    assert.deepEqual(readShot('?theme=dark'), { static: false, theme: null });
  });

  it('reads the theme, and ignores an unknown one', () => {
    assert.deepEqual(readShot('?static=1&theme=dark'), { static: true, theme: 'dark' });
    assert.deepEqual(readShot('?static=1&theme=light'), { static: true, theme: 'light' });
    assert.deepEqual(readShot('?static=1&theme=blue'), { static: true, theme: null });
    assert.deepEqual(readShot('?static'), { static: true, theme: null });
  });
});
