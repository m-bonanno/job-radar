import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import Fastify from 'fastify';

// The desktop app's secret for a launch (#168): only its window counts as this computer, not every account that reaches
// 127.0.0.1. A scratch app with the desktop package's settings (these win over the .env of this computer)
process.env.PORT = '4317';
process.env.AUTH_MODE = 'none';
process.env.UI_PASSWORD = '';
process.env.JOB_RADAR_PACKAGE = 'desktop';
const TOKEN = 'a1'.repeat(32);
process.env.JOB_RADAR_LOCAL_TOKEN = TOKEN;
const { accessHook, fromThisComputer } = await import('../src/access.ts');

const app = Fastify();
app.addHook('onRequest', accessHook);
app.get('/api/x', async (req) => ({ here: fromThisComputer(req) }));
app.get('/', async () => 'pagina');
app.get('/licenses.txt', async () => 'licenze');
await app.ready();

const local = { remoteAddress: '127.0.0.1' };
const host = { host: '127.0.0.1:4317' };

describe('the desktop window', () => {
  it('is sent on to the page without the secret in the address, with it in a cookie', async () => {
    const r = await app.inject({ method: 'GET', url: `/?local=${TOKEN}`, headers: host, ...local });
    assert.equal(r.statusCode, 303);
    assert.equal(r.headers.location, '/');
    const cookie = String(r.headers['set-cookie']);
    assert.match(cookie, new RegExp(`^jr_local=${TOKEN}; Path=/; HttpOnly; SameSite=Strict`));
    const deep = await app.inject({ method: 'GET', url: `/stato?local=${TOKEN}&x=1`, headers: host, ...local });
    assert.equal(deep.headers.location, '/stato?x=1');
    const sneaky = await app.inject({ method: 'GET', url: `/.//altro.example/?local=${TOKEN}`, headers: host, ...local });
    assert.ok(!String(sneaky.headers.location).startsWith('//'), String(sneaky.headers.location));
  });

  it('then counts as this computer, with no password', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/x', headers: { ...host, cookie: `altro=1; jr_local=${TOKEN}` }, ...local });
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.json(), { here: true });
  });
});

describe('another program or account of the computer', () => {
  it('is not this computer without the secret, nor with a wrong one', async () => {
    for (const cookie of [undefined, 'jr_local=sbagliato', `jr_local=${TOKEN.slice(0, -1)}b`]) {
      const r = await app.inject({ method: 'GET', url: '/api/x', headers: { ...host, ...(cookie && { cookie }) }, ...local });
      assert.equal(r.statusCode, 403, String(cookie));
      assert.match(r.json().error, /si apre dalla sua finestra/);
    }
  });

  it('gets no cookie for a wrong secret, nor through another name or a proxy', async () => {
    const wrong = await app.inject({ method: 'GET', url: '/?local=sbagliato', headers: host, ...local });
    assert.equal(wrong.statusCode, 403);
    assert.equal(wrong.headers['set-cookie'], undefined);
    const proxied = await app.inject({ method: 'GET', url: `/?local=${TOKEN}`, headers: { ...host, 'x-forwarded-for': '10.0.0.2' }, ...local });
    assert.equal(proxied.headers['set-cookie'], undefined);
    const lan = await app.inject({ method: 'GET', url: `/?local=${TOKEN}`, headers: host, remoteAddress: '192.168.1.50' });
    assert.equal(lan.headers['set-cookie'], undefined);
  });

  it('may still read the libraries\' licences, which the window opens in the browser', async () => {
    const r = await app.inject({ method: 'GET', url: '/licenses.txt', headers: host, ...local });
    assert.equal(r.statusCode, 200);
  });
});
