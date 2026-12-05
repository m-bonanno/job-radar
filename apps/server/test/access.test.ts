import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import Fastify from 'fastify';

// The access rules on a scratch app (these settings win over the .env of this computer)
process.env.PORT = '4317';
process.env.UI_PASSWORD = 'prova-segreta';
process.env.ALLOWED_HOSTS = 'pc.tail1234.ts.net';
const { accessHook, lanAddresses, lastForwardedFor, weakPassword } = await import('../src/access.ts');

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
    const other = await app.inject({ method: 'GET', url: '/api/x', headers: { host: 'evil.example' }, ...local });
    assert.equal(other.statusCode, 421);
  });

  it('asks for the password from loopback by any non-loopback name, even without proxy headers (TCP forwards)', async () => {
    const none = await app.inject({ method: 'GET', url: '/api/x', headers: { host: 'pc.tail1234.ts.net:4317' }, ...local });
    assert.equal(none.statusCode, 401);
    const ok = await app.inject({ method: 'GET', url: '/api/x', headers: { host: 'pc.tail1234.ts.net:4317', authorization: basic('prova-segreta') }, ...local });
    assert.equal(ok.statusCode, 200);
    const via = await app.inject({ method: 'GET', url: '/api/x', headers: { host: '127.0.0.1:4317', via: '1.1 proxy' }, ...local });
    assert.equal(via.statusCode, 401);
  });

  it('locks out by the address the nearest proxy added, which the client cannot rotate', async () => {
    for (let i = 0; i < 5; i++) {
      await app.inject({ method: 'GET', url: '/api/x', ...local,
        headers: { host: 'pc.tail1234.ts.net', 'x-forwarded-for': `10.0.0.${i}, 100.64.0.9`, authorization: basic('sbagliata') } });
    }
    const r = await app.inject({ method: 'GET', url: '/api/x', ...local,
      headers: { host: 'pc.tail1234.ts.net', 'x-forwarded-for': '10.0.0.99, 100.64.0.9', authorization: basic('prova-segreta') } });
    assert.equal(r.statusCode, 429);
    // Another device behind the same proxy is not locked out by it
    const other = await app.inject({ method: 'GET', url: '/api/x', ...local,
      headers: { host: 'pc.tail1234.ts.net', 'x-forwarded-for': '100.64.0.10', authorization: basic('prova-segreta') } });
    assert.equal(other.statusCode, 200);
  });

  it('stops all proxied guessing after 20 wrong passwords, whatever the headers say', async () => {
    for (let i = 0; i < 20; i++) {
      await app.inject({ method: 'GET', url: '/api/x', ...local,
        headers: { host: 'pc.tail1234.ts.net', 'x-forwarded-for': `100.64.1.${i}`, authorization: basic('sbagliata') } });
    }
    const r = await app.inject({ method: 'GET', url: '/api/x', ...local,
      headers: { host: 'pc.tail1234.ts.net', 'x-forwarded-for': '100.64.2.1', authorization: basic('prova-segreta') } });
    assert.equal(r.statusCode, 429);
    // This computer's own browser is never locked out
    const me = await app.inject({ method: 'GET', url: '/api/x', headers: { host: '127.0.0.1:4317' }, ...local });
    assert.equal(me.statusCode, 200);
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

  // Last: it locks every other device out for the rest of this file
  it('stops all guessing from other devices after 50 wrong passwords, whatever addresses they use (#168)', async () => {
    for (let i = 0; i < 50; i++) {
      await app.inject({ method: 'GET', url: '/api/x', headers: { host: '127.0.0.1:4317', authorization: basic('sbagliata') }, remoteAddress: `10.0.${i}.9` });
    }
    const r = await app.inject({ method: 'GET', url: '/api/x', headers: { host: '127.0.0.1:4317', authorization: basic('prova-segreta') }, remoteAddress: '10.9.9.9' });
    assert.equal(r.statusCode, 429);
    const me = await app.inject({ method: 'GET', url: '/api/x', headers: { host: '127.0.0.1:4317' }, ...local });
    assert.equal(me.statusCode, 200);
  });
});

describe('a short UI_PASSWORD (#168)', () => {
  it('is weak only when it lets other devices in: Job Radar starts anyway, and Stato asks for a longer one', () => {
    assert.equal(weakPassword('corta', true), true);
    assert.equal(weakPassword('abbastanza-lunga', true), false);
    assert.equal(weakPassword('corta', false), false);
    assert.equal(weakPassword(undefined, true), false);
  });
});

describe('the addresses for a phone on the same Wi-Fi', () => {
  const card = (address: string, internal = false) => ({ address, family: 'IPv4', internal });
  const v6 = { address: 'fe80::1', family: 'IPv6', internal: false };

  it('are the network cards\' private addresses, never a VPN tunnel nor a container bridge', () => {
    assert.deepEqual(lanAddresses({
      lo: [card('127.0.0.1', true)],
      enp3s0: [card('192.168.1.20'), v6],
      wlp2s0: [card('192.168.1.20'), card('10.0.0.7')],
      tun0: [card('10.8.0.2')],
      wg0: [card('10.66.0.3')],
      'wg0-mullvad': [card('10.64.1.9')],
      tailscale0: [card('100.101.102.103')],
      nordlynx: [card('10.5.0.2')],
      utun3: [card('10.7.0.1')],
      docker0: [card('172.17.0.1')],
      'br-3f2a9c1d7e6b': [card('172.18.0.1')],
      virbr0: [card('192.168.122.1')],
      'OpenVPN TAP-Windows6': [card('10.9.0.4')],
      Ethernet: [card('172.20.10.5')],
      eth1: [card('8.8.4.4')],
    }), ['192.168.1.20', '10.0.0.7', '172.20.10.5']);
  });
});

describe('the Forwarded header (RFC 7239)', () => {
  it('takes the last for=, the one the nearest proxy added, quoted or not', () => {
    assert.equal(lastForwardedFor('for=192.0.2.60;proto=http;by=203.0.113.43'), '192.0.2.60');
    assert.equal(lastForwardedFor('for=192.0.2.43, for="[2001:db8:cafe::17]:4711"'), '[2001:db8:cafe::17]:4711');
    assert.equal(lastForwardedFor('proto=https; For=100.64.0.7'), '100.64.0.7');
    assert.equal(lastForwardedFor(undefined), '');
    assert.equal(lastForwardedFor('by=203.0.113.43'), '');
  });

  it('stays quick on a header made to be slow (CodeQL #1)', () => {
    const start = performance.now();
    lastForwardedFor(`for=${'for=!'.repeat(3000)}`);
    assert.ok(performance.now() - start < 50);
  });
});
