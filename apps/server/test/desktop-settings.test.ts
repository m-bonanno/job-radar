import assert from 'node:assert/strict';
import type { ServerResponse } from 'node:http';
import { PassThrough } from 'node:stream';
import { after, describe, it } from 'node:test';

// The desktop app's own settings in Impostazioni (#163): the page asks the app's shell to start with the computer or
// not, or to quit, with a line on the server's output; the shell says what it does on the server's input (main.rs).
// No shell here: its asks are kept below, and its lines are written to a stream. This copy is the desktop app, whose
// shell listens; a password lets other devices in, to show that quitting works only from this computer.
process.env.PORT = '4317';
process.env.JOB_RADAR_PACKAGE = 'desktop';
process.env.JOB_RADAR_UPDATER = '1';
process.env.UI_PASSWORD = 'prova-segreta-lunga';

const { buildApp } = await import('../src/app.ts');
const { addClient } = await import('../src/events.ts');
const { shell, shellSaid, listenToShell } = await import('../src/updates.ts');
const { autostartAsk, desktopApp, desktopSaid, openAsk, QUIT_ASK } = await import('../src/desktop.ts');

const asked: string[] = [];
shell.ask = (line) => void asked.push(line);

const app = await buildApp();
after(() => app.close());
const local = { remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' } };

/** The events an open page hears */
const heard: string[] = [];
const page = {
  writeHead: () => page,
  write: (chunk: string) => {
    const m = /^event: (\w+)\n/.exec(chunk);
    if (m) heard.push(m[1]!);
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

describe('«Avvia con il computer» in Impostazioni', () => {
  it('is unknown until the app says', () => {
    assert.deepEqual(desktopApp(), { startsWithComputer: null });
  });

  it('asks the app on a line of its own', async () => {
    const on = await app.inject({ method: 'PUT', url: '/api/desktop', payload: { startsWithComputer: true }, ...local });
    assert.equal(on.statusCode, 200, on.body);
    const off = await app.inject({ method: 'PUT', url: '/api/desktop', payload: { startsWithComputer: false }, ...local });
    assert.equal(off.statusCode, 200, off.body);
    assert.deepEqual(asked, ['@job-radar-shell autostart on\n', '@job-radar-shell autostart off\n']);
    assert.equal(autostartAsk(true), asked[0]);
    const wrong = await app.inject({ method: 'PUT', url: '/api/desktop', payload: { startsWithComputer: 'yes' }, ...local });
    assert.equal(wrong.statusCode, 400);
    assert.equal(asked.length, 2);
  });

  it('shows what the app says, and the open pages load Stato again', async () => {
    const input = new PassThrough();
    listenToShell(input, [shellSaid, desktopSaid]);
    heard.length = 0;
    input.write('autostart on\r\n');
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(desktopApp(), { startsWithComputer: true });
    assert.deepEqual(heard, ['status']);
    // The same again changes nothing; lines that aren't its own are left to the others
    input.write('autostart on\nautostart maybe\nautostart off now\nupdate none\n');
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(desktopApp(), { startsWithComputer: true });
    assert.deepEqual(heard, ['status', 'update']);
    input.write('autostart off\n');
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(desktopApp(), { startsWithComputer: false });
    input.end();
  });
});

describe('«Spegni Job Radar» in Impostazioni', () => {
  it('asks the app to quit, only from this computer', async () => {
    asked.length = 0;
    const phone = await app.inject({
      method: 'POST', url: '/api/desktop/quit', remoteAddress: '192.168.1.50',
      headers: { host: '127.0.0.1:4317', authorization: `Basic ${Buffer.from('chiunque:prova-segreta-lunga').toString('base64')}` },
    });
    assert.equal(phone.statusCode, 403);
    assert.match(phone.json<{ error: string }>().error, /solo dal computer su cui gira/);
    assert.deepEqual(asked, []);

    const here = await app.inject({ method: 'POST', url: '/api/desktop/quit', ...local });
    assert.equal(here.statusCode, 200, here.body);
    assert.deepEqual(asked, [QUIT_ASK]);
    assert.equal(QUIT_ASK, '@job-radar-shell quit\n');
  });
});

describe('«Apri la cartella dei dati» and «… delle copie»', () => {
  it('asks the app to show the folder, only from this computer and only these two', async () => {
    asked.length = 0;
    for (const folder of ['data', 'backups'] as const) {
      const res = await app.inject({ method: 'POST', url: '/api/desktop/open', payload: { folder }, ...local });
      assert.equal(res.statusCode, 200, res.body);
    }
    assert.deepEqual(asked, ['@job-radar-shell open data\n', '@job-radar-shell open backups\n']);
    assert.equal(openAsk('data'), asked[0]);
    const other = await app.inject({ method: 'POST', url: '/api/desktop/open', payload: { folder: '../..' }, ...local });
    assert.equal(other.statusCode, 400);
    const phone = await app.inject({
      method: 'POST', url: '/api/desktop/open', payload: { folder: 'data' }, remoteAddress: '192.168.1.50',
      headers: { host: '127.0.0.1:4317', authorization: `Basic ${Buffer.from('chiunque:prova-segreta-lunga').toString('base64')}` },
    });
    assert.equal(phone.statusCode, 403);
    assert.equal(asked.length, 2);
  });
});
