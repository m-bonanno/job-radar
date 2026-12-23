import assert from 'node:assert/strict';
import dns from 'node:dns';
import dnsPromises from 'node:dns/promises';
import { createServer, get as httpGet, type IncomingMessage } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { gzipSync } from 'node:zlib';
import {
  BlockedUrlError, checkPublicUrl, isHomeUrl, isPrivateAddress, publicLookup, readCapped, RefusedHostError, safeFetch, toResponse,
} from '../src/net.ts';

describe('addresses a posting may not make us call', () => {
  it('blocks private, loopback and reserved addresses, also in their IPv6 forms', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.169.254', '100.64.0.7', '0.0.0.0',
      '::1', '::', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:c0a8:101', '::7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::',
      'fd00::1', 'fe80::1', 'not an ip']) {
      assert.equal(isPrivateAddress(ip), true, ip);
    }
  });

  it('lets public addresses through', () => {
    for (const ip of ['8.8.8.8', '151.101.1.69', '2a00:1450:4002:80a::200e', '::ffff:8.8.8.8']) assert.equal(isPrivateAddress(ip), false, ip);
  });

  it('refuses URLs that spell a private address in other ways', async () => {
    for (const url of ['http://[::ffff:127.0.0.1]/', 'http://[::ffff:c0a8:101]/', 'http://[::7f00:1]/', 'http://2130706433/',
      'http://0x7f.1/', 'http://127.1/', 'http://[::1]/', 'http://localhost.:8080/', 'ftp://example.com/']) {
      await assert.rejects(checkPublicUrl(url), BlockedUrlError, url);
    }
  });
});

describe('the address is checked again when connecting', () => {
  it('refuses a name that resolves to a private address at connection time', async () => {
    const error = await new Promise<Error | null>((resolve) => publicLookup('localhost', { all: true }, (err) => resolve(err)));
    assert.ok(error instanceof BlockedUrlError);
  });

  it('refuses a name that turns private between the check and the connection (DNS rebinding)', async (t) => {
    t.mock.method(dnsPromises, 'lookup', async () => [{ address: '93.184.216.34', family: 4 }]);
    t.mock.method(dns, 'lookup', (_host: string, _options: unknown, callback: (err: null, list: unknown) => void) => {
      callback(null, [{ address: '127.0.0.1', family: 4 }]);
    });
    syncBuiltinESMExports();
    try {
      await assert.rejects(safeFetch('http://rebind.example/', { timeoutMs: 2_000 }), BlockedUrlError);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });

  it('turns the answer into a web Response, the body decompressed', async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'gzip' });
      res.end(gzipSync('<p>Offerta di lavoro</p>'));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/annuncio`);
      const msg = await new Promise<IncomingMessage>((resolve) => httpGet(url, resolve));
      const res = toResponse(msg, url);
      assert.equal(res.ok, true);
      assert.equal(res.url, url.href);
      assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
      assert.equal(res.headers.get('content-encoding'), null);
      assert.equal(await readCapped(res, 1_000), '<p>Offerta di lavoro</p>');
    } finally {
      server.close();
    }
  });
});

describe('hosts the caller refuses', () => {
  it('asks nothing of a refused host, not even its name, also written with a final dot', async (t) => {
    const lookups = t.mock.method(dnsPromises, 'lookup', async () => [{ address: '93.184.216.34', family: 4 }]);
    syncBuiltinESMExports();
    const hosts: string[] = [];
    const refuse = (host: string) => {
      hosts.push(host);
      return host === 'lnkd.in' || host.endsWith('.linkedin.com');
    };
    try {
      await assert.rejects(safeFetch('https://lnkd.in/abc', { refuse }), RefusedHostError);
      await assert.rejects(safeFetch('https://WWW.LinkedIn.com./jobs/view/1', { refuse }), RefusedHostError);
      assert.deepEqual(hosts, ['lnkd.in', 'www.linkedin.com']);
      assert.equal(lookups.mock.callCount(), 0);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
});

describe('an address at home', () => {
  it('is this computer, the home network or a Docker service, however it is written; never one on the internet', () => {
    for (const url of ['http://127.0.0.1:8080/v1', 'http://localhost:11434/v1', 'http://llm:8080/v1', 'http://host.docker.internal:1234/v1', 'http://192.168.1.20:8080',
      'http://10.0.0.5', 'http://172.20.0.2:8080', 'http://[::1]:8080/v1', 'http://[fd12::1]', 'http://2130706433']) assert.equal(isHomeUrl(url), true, url);
    for (const url of ['https://api.example.com/v1', 'http://10.example.com', 'http://8.8.8.8', 'http://134744072', 'http://172.32.0.1', 'http://100.100.1.1',
      'http://[2606:4700::1111]', 'http://localhost.example.com', 'http://169.254.169.254', '', 'llm']) assert.equal(isHomeUrl(url), false, url);
  });
});
