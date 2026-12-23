import assert from 'node:assert/strict';
import type { ServerResponse } from 'node:http';
import { PassThrough } from 'node:stream';
import { after, describe, it } from 'node:test';
import type { UpdateInstall, UpdateStatus } from '../../../shared/types.ts';

// «Aggiorna ora» in the desktop app (#113): the server asks the app's shell with a line on its output, and the shell
// tells how the update goes with lines on the server's input (main.rs). No shell here: its asks are kept below, and
// its lines are written to a stream. This copy is the desktop app, version 1.2.3, whose shell can update it.
process.env.PORT = '4317';
process.env.APP_VERSION = '1.2.3';
process.env.JOB_RADAR_PACKAGE = 'desktop';
process.env.JOB_RADAR_UPDATER = '1';

const { buildApp } = await import('../src/app.ts');
const { addClient } = await import('../src/events.ts');
const { howText, listenToShell, RELEASES_URL, shell, shellSaid, startInstall, UPDATE_ASK, updateStatus } = await import('../src/updates.ts');

const asked: string[] = [];
shell.ask = (line) => void asked.push(line);

const app = await buildApp();
after(() => app.close());
const install = () => app.inject({ method: 'POST', url: '/api/update/install', remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' } });

/** What an open page hears of the update */
const heard: UpdateInstall[] = [];
const page = {
  writeHead: () => page,
  write: (chunk: string) => {
    const m = /^event: update\ndata: (.*)\n\n$/.exec(chunk);
    if (m) heard.push(JSON.parse(m[1]!) as UpdateInstall);
    return true;
  },
  on: (event: string, fn: () => void) => {
    if (event === 'close') closePage = fn;
    return page;
  },
};
let closePage = () => {};
addClient(page as unknown as ServerResponse);
after(() => closePage());

describe('«Aggiorna ora» in the desktop app', () => {
  it('is how this copy updates, by its releases page when it fails', () => {
    const status = updateStatus();
    assert.equal(status.how, 'app');
    assert.equal(status.howUrl, RELEASES_URL);
    assert.equal(status.install, null);
    assert.equal(howText('app'), 'Per aggiornare basta un clic: «Nuova versione», in alto o nell\'icona di stato accanto alla campanella, poi «Aggiorna ora».');
  });

  it('asks the shell once, on a line of its own, and the page hears it was asked', async () => {
    const res = await install();
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json<UpdateStatus>().install, { state: 'checking', percent: null, error: null });
    assert.deepEqual(asked, [UPDATE_ASK]);
    assert.match(UPDATE_ASK, /^@job-radar-shell update\n$/);
    assert.deepEqual(heard.at(-1), { state: 'checking', percent: null, error: null });
    // Pressed again while it goes: not asked twice
    assert.equal((await install()).statusCode, 200);
    assert.equal(asked.length, 1);
  });

  it('hears from the shell how it goes, and the page with it', async () => {
    const input = new PassThrough();
    listenToShell(input);
    input.write('update downloading 0\nupdate downloading 40\r\n');
    input.write('a line that is not for it\nupdate downloading 250\n');
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(heard.slice(-3).map((i) => i.percent), [0, 40, 100]);
    assert.deepEqual(updateStatus().install, { state: 'downloading', percent: 100, error: null });
    input.write('update installing\n');
    await new Promise((r) => setImmediate(r));
    assert.equal(updateStatus().install?.state, 'installing');
    input.end();
  });

  it('says why it failed, and can be pressed again', async () => {
    shellSaid(`update failed error sending request for url (https://github.com/…): ${'x'.repeat(400)}`);
    const failed = updateStatus().install!;
    assert.equal(failed.state, 'failed');
    assert.equal(failed.error!.length, 300);
    assert.match(failed.error!, /^error sending request/);
    assert.equal((await install()).statusCode, 200);
    assert.equal(asked.length, 2);
    // No newer version for this computer yet: said so, and asked again on the next press
    shellSaid('update none');
    assert.deepEqual(updateStatus().install, { state: 'none', percent: null, error: null });
    startInstall();
    assert.equal(asked.length, 3);
  });

  it('asks again when the shell has said nothing for a long while', () => {
    const now = Date.now();
    shellSaid('update downloading 5', now);
    startInstall(now + 60_000);
    assert.equal(asked.length, 3, 'still going');
    startInstall(now + 11 * 60_000);
    assert.equal(asked.length, 4, 'taken as lost');
  });
});
