import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BlockedUrlError, checkPublicUrl, isPrivateAddress } from '../src/net.ts';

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
