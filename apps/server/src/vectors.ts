// A posting's text as numbers (embeddings.ts): kept in SQLite as float32 bytes, compared by the angle between them.
// Vectors are stored with length 1, so how alike two are is their dot product (the cosine), from -1 to 1.

/** The same direction, length 1 (a zero vector stays zero) */
export function normalized(v: Float32Array): Float32Array {
  let sum = 0;
  for (const x of v) sum += x * x;
  const length = Math.sqrt(sum);
  return length ? v.map((x) => x / length) : v;
}

/** How alike two vectors of length 1 are: 1 the same, around 0 unrelated (only their common length counts) */
export function similarity(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += a[i]! * b[i]!;
  return sum;
}

/** For a BLOB column */
export const toBlob = (v: Float32Array): Uint8Array => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);

/** Out of a BLOB column (copied: SQLite's bytes may not be aligned for floats) */
export const fromBlob = (b: Uint8Array): Float32Array => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
