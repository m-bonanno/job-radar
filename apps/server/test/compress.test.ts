import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';

// The API's answers compressed for the browsers that accept it (#169), with Node's own zlib. A scratch database
// (test/setup.ts); invented names only.
process.env.PORT = '4317';
process.env.AUTH_MODE = 'none';
const { encodingFor, MIN_COMPRESS_BYTES } = await import('../src/compress.ts');
const { buildApp } = await import('../src/app.ts');
const app = await buildApp();
await app.ready();
after(() => app.close());

const get = (url: string, encoding?: string) => app.inject({
  method: 'GET', url, remoteAddress: '127.0.0.1',
  headers: { host: '127.0.0.1:4317', ...(encoding !== undefined && { 'accept-encoding': encoding }) },
});

describe('which encoding a browser gets', () => {
  it('brotli first, then gzip, as Accept-Encoding allows', () => {
    assert.equal(encodingFor('gzip, deflate, br, zstd'), 'br');
    assert.equal(encodingFor('gzip, deflate'), 'gzip');
    assert.equal(encodingFor('br;q=0, gzip;q=0.5'), 'gzip');
    assert.equal(encodingFor('*'), 'br');
    assert.equal(encodingFor('*;q=0'), null);
    assert.equal(encodingFor('identity'), null);
    assert.equal(encodingFor(''), null);
    assert.equal(encodingFor(undefined), null);
  });
});

describe('the API\'s answers', async () => {
  // A few profiles make the list long enough to be worth compressing
  for (const name of ['Alex Prova', 'Bea Prova', 'Cris Prova', 'Dani Prova']) {
    await app.inject({
      method: 'POST', url: '/api/profiles', remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' },
      payload: { name, town: 'Borgo di Prova', queries: ['segretario', 'receptionist', 'impiegato amministrativo'] },
    });
  }

  it('go compressed when the browser accepts it, and read back the same', async () => {
    const plain = await get('/api/profiles');
    assert.equal(plain.headers['content-encoding'], undefined);
    assert.ok(plain.rawPayload.length >= MIN_COMPRESS_BYTES, `a long enough answer (${plain.rawPayload.length} bytes)`);
    assert.match(String(plain.headers.vary), /Accept-Encoding/);

    const br = await get('/api/profiles', 'gzip, deflate, br');
    assert.equal(br.headers['content-encoding'], 'br');
    assert.ok(br.rawPayload.length < plain.rawPayload.length);
    assert.equal(Number(br.headers['content-length']), br.rawPayload.length);
    assert.deepEqual(JSON.parse(brotliDecompressSync(br.rawPayload).toString()), plain.json());

    const gz = await get('/api/profiles', 'gzip');
    assert.equal(gz.headers['content-encoding'], 'gzip');
    assert.deepEqual(JSON.parse(gunzipSync(gz.rawPayload).toString()), plain.json());
  });

  it('leave small answers as they are', async () => {
    const r = await get('/api/profiles/nessuno00001/ai', 'br');
    assert.equal(r.statusCode, 404);
    assert.equal(r.headers['content-encoding'], undefined);
    assert.equal(r.json<{ error: string }>().error, 'Profilo non trovato.');
  });
});
