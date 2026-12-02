import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readShot } from '../../web/src/lib/shot.ts';

// The web UI's screenshot view (scripts/screenshots.sh): what the address asks for

describe('screenshot view', () => {
  it('is off for a normal address, whatever else it says', () => {
    assert.deepEqual(readShot(''), { static: false, open: null, theme: null });
    assert.deepEqual(readShot('?open=freehire:abc&theme=dark'), { static: false, open: null, theme: null });
  });

  it('reads the posting to open and the theme', () => {
    assert.deepEqual(readShot('?static=1&open=freehire:abc&theme=dark'), { static: true, open: 'freehire:abc', theme: 'dark' });
    assert.deepEqual(readShot('?static=1&theme=light'), { static: true, open: null, theme: 'light' });
    assert.deepEqual(readShot('?static=1&open=jooble%3A42'), { static: true, open: 'jooble:42', theme: null });
  });

  it('ignores an unknown theme and an empty posting', () => {
    assert.deepEqual(readShot('?static=1&theme=blue&open='), { static: true, open: null, theme: null });
    assert.deepEqual(readShot('?static&open=%20'), { static: true, open: null, theme: null });
  });
});
