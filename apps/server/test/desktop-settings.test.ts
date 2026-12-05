import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { dirname } from 'node:path';
import { parseEnv } from 'node:util';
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
const { autostartAsk, desktopApp, desktopSaid, handPickedHost, openAsk, QUIT_ASK, RESTART_ASK } = await import('../src/desktop.ts');
const { ENV_FILE } = await import('../src/config.ts');
const { envValue, withSettings } = await import('../src/envFile.ts');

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
    assert.deepEqual(desktopApp(), { startsWithComputer: null, phone: false, phonePassword: true });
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
    assert.deepEqual(desktopApp(), { startsWithComputer: true, phone: false, phonePassword: true });
    assert.deepEqual(heard, ['status']);
    // The same again changes nothing; lines that aren't its own are left to the others
    input.write('autostart on\nautostart maybe\nautostart off now\nupdate none\n');
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(desktopApp(), { startsWithComputer: true, phone: false, phonePassword: true });
    assert.deepEqual(heard, ['status', 'update']);
    input.write('autostart off\n');
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(desktopApp(), { startsWithComputer: false, phone: false, phonePassword: true });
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

describe('«Dal telefono» in the desktop app', () => {
  it('writes a password so the .env reads it back the same, whatever it holds', () => {
    for (const password of ['semplice-e-lunga', 'con # e spazi in mezzo', `l'apostrofo`, 'le "virgolette"', 'il `segno`',
      String.raw`una \n che non va a capo`, `l'apostrofo e le "virgolette"`, `l'apostrofo e il ${'`'}segno${'`'}`, '=uguale=']) {
      const value = envValue(password);
      assert.ok(value, password);
      assert.equal(parseEnv(withSettings('#UI_PASSWORD=\n', { UI_PASSWORD: value })).UI_PASSWORD, password);
    }
    assert.equal(envValue('tutti e tre: \' " `'), null);
    assert.equal(envValue('a\ncapo'), null);
  });

  it('changes only its lines: on under its explanation, off behind a #, the rest as it was', () => {
    const template = '# Impostazioni avanzate\n\n# --- Dal telefono ---\n#HOST=0.0.0.0\n#UI_PASSWORD=\n\n#PORT=4318\nLLM_BASE_URL=http://127.0.0.1:11434\n';
    const on = withSettings(template, { HOST: "'0.0.0.0'", UI_PASSWORD: "'una-password-lunga'" });
    assert.equal(on, "# Impostazioni avanzate\n\n# --- Dal telefono ---\nHOST='0.0.0.0'\nUI_PASSWORD='una-password-lunga'\n\n#PORT=4318\nLLM_BASE_URL=http://127.0.0.1:11434\n");
    const off = withSettings(on, { HOST: null });
    assert.match(off, /^#HOST='0\.0\.0\.0'$/m);
    assert.match(off, /^UI_PASSWORD='una-password-lunga'$/m, 'the password stays for next time');
    assert.deepEqual(parseEnv(off), { UI_PASSWORD: 'una-password-lunga', LLM_BASE_URL: 'http://127.0.0.1:11434' });
    // A key set twice keeps one line; a key nowhere comes at the end; an empty file gets its line
    assert.equal(withSettings('HOST=a\nHOST=b\n', { HOST: 'c' }), 'HOST=c\n#HOST=b\n');
    assert.equal(withSettings('PORT=4318\n', { HOST: 'x' }), 'PORT=4318\nHOST=x\n');
    assert.equal(withSettings('', { HOST: 'x' }), 'HOST=x\n');
    assert.equal(withSettings('HOSTNAME=pc\n', { HOST: null }), 'HOSTNAME=pc\n');
  });

  it('leaves an address written by hand alone: the app\'s window goes there', () => {
    for (const host of ['0.0.0.0', '::', '127.0.0.1', '::1', 'localhost']) assert.equal(handPickedHost(host), false, host);
    assert.equal(handPickedHost('192.168.1.20'), true);
  });

  it('opens Job Radar to the phone with a password, and the app starts it again', async () => {
    assert.equal(dirname(ENV_FILE), process.env.JOB_RADAR_HOME, 'a scratch .env, never the repository\'s');
    mkdirSync(dirname(ENV_FILE), { recursive: true });
    writeFileSync(ENV_FILE, '# --- Dal telefono ---\n#HOST=0.0.0.0\n#UI_PASSWORD=\n');
    asked.length = 0;
    const short = await app.inject({ method: 'PUT', url: '/api/desktop/phone', payload: { on: true, password: 'corta' }, ...local });
    assert.equal(short.statusCode, 400);
    assert.match(short.json<{ error: string }>().error, /almeno 10 caratteri/);
    const spaced = await app.inject({ method: 'PUT', url: '/api/desktop/phone', payload: { on: true, password: ' con uno spazio' }, ...local });
    assert.equal(spaced.statusCode, 400);
    assert.deepEqual(asked, [], 'nothing written, nothing restarted');

    const on = await app.inject({ method: 'PUT', url: '/api/desktop/phone', payload: { on: true, password: "l'altra password" }, ...local });
    assert.equal(on.statusCode, 200, on.body);
    assert.deepEqual(on.json(), { restarting: true });
    assert.deepEqual(asked, [RESTART_ASK]);
    assert.equal(RESTART_ASK, '@job-radar-shell restart\n');
    assert.deepEqual(parseEnv(readFileSync(ENV_FILE, 'utf8')), { HOST: '0.0.0.0', UI_PASSWORD: "l'altra password" });
    if (process.platform !== 'win32') assert.equal(statSync(ENV_FILE).mode & 0o777, 0o600);
    assert.equal(existsSync(`${ENV_FILE}.new`), false);

    // Off: the network closed, the password kept; on again without one: the one set before (UI_PASSWORD here)
    const off = await app.inject({ method: 'PUT', url: '/api/desktop/phone', payload: { on: false }, ...local });
    assert.equal(off.statusCode, 200, off.body);
    assert.deepEqual(parseEnv(readFileSync(ENV_FILE, 'utf8')), { UI_PASSWORD: "l'altra password" });
    const again = await app.inject({ method: 'PUT', url: '/api/desktop/phone', payload: { on: true, password: '' }, ...local });
    assert.equal(again.statusCode, 200, again.body);
    assert.deepEqual(parseEnv(readFileSync(ENV_FILE, 'utf8')), { HOST: '0.0.0.0', UI_PASSWORD: "l'altra password" });
    assert.equal(asked.length, 3);
  });

  it('is changed only from this computer, never from the phone it opens to', async () => {
    asked.length = 0;
    const phone = await app.inject({
      method: 'PUT', url: '/api/desktop/phone', payload: { on: false }, remoteAddress: '192.168.1.50',
      headers: { host: '127.0.0.1:4317', authorization: `Basic ${Buffer.from('chiunque:prova-segreta-lunga').toString('base64')}` },
    });
    assert.equal(phone.statusCode, 403);
    assert.match(phone.json<{ error: string }>().error, /solo dal computer di Job Radar/);
    const wrong = await app.inject({ method: 'PUT', url: '/api/desktop/phone', payload: { on: 'yes' }, ...local });
    assert.equal(wrong.statusCode, 400);
    assert.deepEqual(asked, []);
  });
});

describe('«Più persone in casa» in the desktop app', () => {
  it('turns sign-in by name and PIN on and off in the .env, and the app starts Job Radar again', async () => {
    mkdirSync(dirname(ENV_FILE), { recursive: true });
    const template = '# --- Più persone in casa ---\n#AUTH_MODE=household\n\n#PORT=4318\n';
    writeFileSync(ENV_FILE, template);
    asked.length = 0;
    const on = await app.inject({ method: 'PUT', url: '/api/desktop/household', payload: { on: true }, ...local });
    assert.equal(on.statusCode, 200, on.body);
    assert.deepEqual(on.json(), { restarting: true });
    assert.equal(readFileSync(ENV_FILE, 'utf8'), '# --- Più persone in casa ---\nAUTH_MODE=household\n\n#PORT=4318\n');
    const off = await app.inject({ method: 'PUT', url: '/api/desktop/household', payload: { on: false }, ...local });
    assert.equal(off.statusCode, 200, off.body);
    assert.equal(readFileSync(ENV_FILE, 'utf8'), template);
    assert.deepEqual(asked, [RESTART_ASK, RESTART_ASK]);
  });

  it('is changed only from this computer', async () => {
    asked.length = 0;
    const phone = await app.inject({
      method: 'PUT', url: '/api/desktop/household', payload: { on: true }, remoteAddress: '192.168.1.50',
      headers: { host: '127.0.0.1:4317', authorization: `Basic ${Buffer.from('chiunque:prova-segreta-lunga').toString('base64')}` },
    });
    assert.equal(phone.statusCode, 403);
    const wrong = await app.inject({ method: 'PUT', url: '/api/desktop/household', payload: {}, ...local });
    assert.equal(wrong.statusCode, 400);
    assert.deepEqual(asked, []);
  });
});
