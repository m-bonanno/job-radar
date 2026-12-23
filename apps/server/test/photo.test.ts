import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PHOTO } from '../../../shared/rules.ts';
import { cleanJpeg } from '../src/photo.ts';
import { JPEG } from './jpeg.ts';

// The photo of a profile (#337): what a page sends is checked and loses its hidden data before it is kept.

const REFUSED = 'Non è un\'immagine che posso usare: scegli una foto JPEG, PNG o WebP.';

const segment = (marker: number, data: string) => Buffer.concat([Buffer.from([0xff, marker, 0, data.length + 2]), Buffer.from(data, 'latin1')]);
/** The JPEG with segments after its start */
const withSegments = (...extra: Buffer[]) => Buffer.concat([JPEG.subarray(0, 2), ...extra, JPEG.subarray(2)]);
/** The JPEG with other sizes written in its frame (what it holds stays: nothing here draws it) */
function sized(width: number, height: number) {
  const copy = Buffer.from(JPEG);
  const frame = copy.indexOf(Buffer.from([0xff, 0xc0]));
  copy.writeUInt16BE(height, frame + 5);
  copy.writeUInt16BE(width, frame + 7);
  return copy;
}
const kept = (bytes: Uint8Array) => {
  const clean = cleanJpeg(bytes);
  assert.ok(typeof clean !== 'string', String(clean));
  return Buffer.from(clean);
};

describe('the photo a page sends', () => {
  it('keeps everything but the segment that can hold a small copy of it', () => {
    const app0End = 4 + JPEG.readUInt16BE(4);
    assert.equal(JPEG[3], 0xe0);
    assert.deepEqual(kept(JPEG), Buffer.concat([JPEG.subarray(0, 2), JPEG.subarray(app0End)]));
  });

  it('loses the place where it was taken, comments and what comes after its end', () => {
    const clean = kept(Buffer.concat([
      withSegments(segment(0xe1, 'Exif\0\0GPS 45.6983 9.6773'), segment(0xe1, 'http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>'), segment(0xfe, 'un commento')),
      Buffer.from('in coda'),
    ]));
    assert.deepEqual(clean, kept(JPEG));
    for (const hidden of ['Exif', 'GPS', 'xmpmeta', 'commento', 'JFIF', 'in coda']) assert.equal(clean.includes(hidden), false, hidden);
    assert.deepEqual([...clean.subarray(0, 2), ...clean.subarray(-2)], [0xff, 0xd8, 0xff, 0xd9]);
  });

  it('is square, from 64 to 512 points', () => {
    for (const side of [PHOTO.minSide, 300, PHOTO.maxSide]) kept(sized(side, side));
    for (const [w, h] of [[513, 513], [63, 63], [200, 100], [0, 0]] as const) assert.equal(cleanJpeg(sized(w, h)), REFUSED, `${w} x ${h}`);
  });

  it('is refused when it isn\'t a JPEG, is too heavy, cut short or says a false length, at once', () => {
    const lying = Buffer.from(JPEG);
    lying.writeUInt16BE(0xffff, 4);
    const bad = {
      png: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'),
      text: Buffer.from('non è una foto'),
      nothing: Buffer.alloc(0),
      cut: JPEG.subarray(0, JPEG.length - 40),
      'cut in a table': JPEG.subarray(0, 60),
      lying,
      'without a frame': Buffer.from('ffd8ffd9', 'hex'),
      heavy: Buffer.concat([JPEG.subarray(0, -2), Buffer.alloc(PHOTO.maxBytes, 1), JPEG.subarray(-2)]),
      'only markers': Buffer.alloc(PHOTO.maxBytes, 0xff).fill(0xd8, 1, 2),
    };
    for (const [name, bytes] of Object.entries(bad)) {
      const started = performance.now();
      assert.equal(cleanJpeg(bytes), REFUSED, name);
      assert.ok(performance.now() - started < 50, name);
    }
  });
});
