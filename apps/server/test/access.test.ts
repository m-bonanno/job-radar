import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import Fastify from 'fastify';

// The access rules on a scratch app (these settings win over the .env of this computer)
process.env.PORT = '4317';
process.env.UI_PASSWORD = 'prova-segreta';
process.env.ALLOWED_HOSTS = 'pc.tail1234.ts.net';
const { accessHook } = await import('../src/access.ts');

const app = Fastify();
app.addHook('onRequest', accessHook);
app.get('/api/x', async () => ({ ok: true }));
app.post('/api/x', async () => ({ ok: true }));
await app.ready();

const local = { remoteAddress: '127.0.0.1' };
const lan = { remoteAddress: '192.168.1.50' };
const basic = (pw: string) => `Basic ${Buffer.from(`chiunque:${pw}`).toString('base64')}`;

describe('access', () => {
  it('lets this computer in without a password', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/x', headers: { host: '127.0.0.1:4317' }, ...local });
    assert.equal(r.statusCode, 200);
  });

  it('refuses unknown host names (DNS rebinding)', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/x', headers: { host: 'evil.example:4317' }, ...local });
    assert.equal(r.statusCode, 421);
  });

  it('asks other devices for the password, and accepts the right one', async () => {
    const none = await app.inject({ method: 'GET', url: '/api/x', headers: { host: '127.0.0.1:4317' }, ...lan });
    assert.equal(none.statusCode, 401);
    const ok = await app.inject({ method: 'GET', url: '/api/x', headers: { host: '127.0.0.1:4317', authorization: basic('prova-segreta') }, ...lan });
    assert.equal(ok.statusCode, 200);
  });

  it('asks for the password through a proxy on this computer (HTTPS with Tailscale)', async () => {
    const headers = { host: 'pc.tail1234.ts.net', 'x-forwarded-for': '100.64.0.7' };
    const none = await app.inject({ method: 'GET', url: '/api/x', headers, ...local });
    assert.equal(none.statusCode, 401);
    const ok = await app.inject({ method: 'GET', url: '/api/x', headers: { ...headers, authorization: basic('prova-segreta') }, ...local });
    assert.equal(ok.statusCode, 200);
    // The name given in ALLOWED_HOSTS works with and without the port, others still don't
    const direct = await app.inject({ method: 'GET', url: '/api/x', headers: { host: 'pc.tail1234.ts.net:4317' }, ...local });
    assert.equal(direct.statusCode, 200);
    const other = await app.inject({ method: 'GET', url: '/api/x', headers: { host: 'evil.example' }, ...local });
    assert.equal(other.statusCode, 421);
  });

  it('gives the app icons and manifest without the password (a phone installs with them), nothing else', async () => {
    const icon = await app.inject({ method: 'GET', url: '/icon-192.png', headers: { host: '127.0.0.1:4317' }, ...lan });
    assert.notEqual(icon.statusCode, 401);
    const api = await app.inject({ method: 'GET', url: '/api/x?x=/icon-192.png', headers: { host: '127.0.0.1:4317' }, ...lan });
    assert.equal(api.statusCode, 401);
  });

  it('locks out a device after five wrong passwords', async () => {
    const other = { remoteAddress: '192.168.1.77' };
    for (let i = 0; i < 5; i++) {
      await app.inject({ method: 'GET', url: '/api/x', headers: { host: '127.0.0.1:4317', authorization: basic('sbagliata') }, ...other });
    }
    const r = await app.inject({ method: 'GET', url: '/api/x', headers: { host: '127.0.0.1:4317', authorization: basic('prova-segreta') }, ...other });
    assert.equal(r.statusCode, 429);
  });

  it('refuses writes from other sites and anything but JSON', async () => {
    const cross = await app.inject({
      method: 'POST', url: '/api/x', payload: '{}',
      headers: { host: '127.0.0.1:4317', origin: 'https://evil.example', 'content-type': 'application/json' }, ...local,
    });
    assert.equal(cross.statusCode, 403);
    const form = await app.inject({
      method: 'POST', url: '/api/x', payload: 'a=1',
      headers: { host: '127.0.0.1:4317', 'content-type': 'application/x-www-form-urlencoded' }, ...local,
    });
    assert.notEqual(form.statusCode, 200);
    const json = await app.inject({
      method: 'POST', url: '/api/x', payload: '{}',
      headers: { host: '127.0.0.1:4317', origin: 'http://127.0.0.1:4317', 'content-type': 'application/json' }, ...local,
    });
    assert.equal(json.statusCode, 200);
  });
});
