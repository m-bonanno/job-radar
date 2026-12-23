import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PHOTO } from '../../../shared/rules.ts';
import { drawnSide, squareOf } from '../src/lib/photo.ts';

// A profile's photo (#337): the square cut out of a picture and the side it is drawn at (the canvas needs a browser)

describe('the square of a photo', () => {
  it('is the largest one: in the middle across, near the top of a tall picture, where the face is', () => {
    assert.deepEqual(squareOf(800, 400), { x: 200, y: 0, side: 400 });
    assert.deepEqual(squareOf(300, 500), { x: 0, y: 50, side: 300 });
    assert.deepEqual(squareOf(301, 300), { x: 0, y: 0, side: 300 });
  });

  it('is drawn within what the server keeps: a large one made smaller, a small one larger', () => {
    assert.equal(drawnSide(3000), PHOTO.maxSide);
    assert.equal(drawnSide(200), 200);
    assert.equal(drawnSide(20), PHOTO.minSide);
  });
});
