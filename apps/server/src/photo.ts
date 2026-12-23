import { PHOTO } from '../../../shared/rules.ts';

// The photo a page sends (#337), checked before it is kept: a JPEG, square and small, as the page draws it
// (apps/web/src/lib/photo.ts). What a file can hide goes: a phone's photo carries the place where it was taken.

const REFUSED = 'Non è un\'immagine che posso usare: scegli una foto JPEG, PNG o WebP.';

/** Quantization and Huffman tables, restart interval, and the three frames browsers read (baseline to progressive) */
const KEPT = new Set([0xdb, 0xc4, 0xdd, 0xc0, 0xc1, 0xc2]);
const FRAMES = new Set([0xc0, 0xc1, 0xc2]);
const SCAN = 0xda;
const END = 0xd9;

/** The bytes to keep, without APPn and comment segments and anything after the end, or why it is refused */
export function cleanJpeg(bytes: Uint8Array): Uint8Array | string {
  if (bytes.length > PHOTO.maxBytes || bytes[0] !== 0xff || bytes[1] !== 0xd8) return REFUSED;
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let framed = false;
  let scanned = false;
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) return REFUSED;
    // Any number of FF may stand before a marker
    while (bytes[at + 1] === 0xff) at++;
    const marker = bytes[at + 1];
    if (marker === undefined) return REFUSED;
    if (marker === END) {
      kept.push(bytes.subarray(at, at + 2));
      return framed && scanned ? Buffer.concat(kept) : REFUSED;
    }
    const length = (bytes[at + 2] ?? 0) * 256 + (bytes[at + 3] ?? 0);
    let end = at + 2 + length;
    if (length < 2 || end > bytes.length) return REFUSED;
    if (FRAMES.has(marker)) {
      if (framed || length < 8) return REFUSED;
      const height = bytes[at + 5]! * 256 + bytes[at + 6]!;
      const width = bytes[at + 7]! * 256 + bytes[at + 8]!;
      const colours = bytes[at + 9];
      if (width !== height || width < PHOTO.minSide || width > PHOTO.maxSide || (colours !== 1 && colours !== 3)) return REFUSED;
      framed = true;
    }
    if (marker === SCAN) {
      if (!framed) return REFUSED;
      scanned = true;
      // The picture itself follows, up to the next marker: FF00 is an FF of the data, FFD0-FFD7 are its restarts
      while (end < bytes.length && !(bytes[end] === 0xff && bytes[end + 1] !== 0 && !(bytes[end + 1]! >= 0xd0 && bytes[end + 1]! <= 0xd7))) end++;
    }
    if (marker === SCAN || KEPT.has(marker)) kept.push(bytes.subarray(at, end));
    at = end;
  }
  return REFUSED;
}
