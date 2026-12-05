import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { DesktopApp } from '../src/api.ts';
import { closeNote } from '../src/lib/firstSteps.ts';

// Impostazioni → «App sul computer» (#163), in the desktop app's window: «Avvia con il computer» as the app said, and
// «Spegni Job Radar», since closing the window only hides it (settings/DesktopApp.tsx)
register('./tsx-loader.ts', import.meta.url);

/** The app as its server tells it: phone access off, no password set, unless said */
const app = (startsWithComputer: boolean | null, more: Partial<DesktopApp> = {}): DesktopApp =>
  ({ startsWithComputer, phone: false, phonePassword: false, ...more });

async function section(desktop: DesktopApp) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { DesktopAppSettings } = await import('../src/settings/DesktopApp.tsx');
  return load(renderToStaticMarkup(createElement(DesktopAppSettings, { desktop })));
}

describe('«App sul computer» in Impostazioni', () => {
  it('says that closing the window leaves Job Radar on', async () => {
    const $ = await section(app(true));
    assert.equal($('#app h2').text(), 'App sul computer');
    assert.match($('#app > p.hint').text(), /Chiudere la finestra non spegne Job Radar/);
  });

  it('ticks «Avvia con il computer» as the app said, and waits for it before it said', async () => {
    const on = await section(app(true));
    const box = on('label.check:contains("Avvia con il computer") input[type=checkbox]');
    assert.equal(box.length, 1);
    assert.equal(box.prop('checked'), true);
    assert.equal(box.prop('disabled'), false);
    const off = (await section(app(false)))('input[type=checkbox]');
    assert.equal(off.prop('checked'), false);
    const unknown = (await section(app(null)))('input[type=checkbox]');
    assert.equal(unknown.prop('disabled'), true);
  });

  it('has «Spegni Job Radar», which asks first', async () => {
    const $ = await section(app(false));
    const button = $('button:contains("Spegni Job Radar")');
    assert.equal(button.length, 1);
    assert.equal($('dialog').length, 0, 'the question only once pressed');
    assert.match($('#app').text(), /Come «Esci» nel menu della sua icona/);
  });

  it('opens the data folder, where the .env explains the advanced settings', async () => {
    const $ = await section(app(true));
    assert.equal($('button:contains("Apri la cartella dei dati")').length, 1);
    assert.match($('#app').text(), /file \.env delle impostazioni\s+avanzate \(più persone in casa/);
  });
});

async function phone(desktop: DesktopApp) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { PhoneAccess } = await import('../src/settings/DesktopApp.tsx');
  return load(renderToStaticMarkup(createElement(PhoneAccess, { desktop })));
}

describe('«Dal telefono» in the desktop app', () => {
  it('asks for a password of 10 characters at least, without naming a setting or a file', async () => {
    const $ = await phone(app(true));
    const field = $('label.field:contains("Password per il telefono") input[type=password]');
    assert.equal(field.length, 1);
    assert.equal(field.attr('autocomplete'), 'new-password');
    assert.match($.text(), /Almeno 10 caratteri: il telefono la chiede la prima volta/);
    assert.doesNotMatch($.text(), /UI_PASSWORD|HOST|\.env/);
    // Nothing typed yet and no password set before: nothing to open with
    assert.equal($('button:contains("Apri al telefono")').prop('disabled'), true);
    assert.match($.text(), /Job Radar si riavvia per qualche secondo/);
  });

  it('opens with the password set before, which may be kept', async () => {
    const $ = await phone(app(true, { phonePassword: true }));
    assert.equal($('button:contains("Apri al telefono")').prop('disabled'), false);
    assert.match($.text(), /Lasciala vuota per tenere quella scelta l'altra volta/);
  });

  it('once open, changes the password or closes it again', async () => {
    const $ = await phone(app(true, { phone: true, phonePassword: true }));
    assert.equal($('label.field span').text(), 'Nuova password per il telefono');
    assert.equal($('button:contains("Apri al telefono")').length, 0);
    assert.equal($('button:contains("Cambia la password")').prop('disabled'), true, 'until a new one is typed');
    assert.equal($('button:contains("Chiudi l\'accesso dal telefono")').prop('disabled'), false);
    assert.doesNotMatch($.text(), /Lasciala vuota/);
  });
});

describe('the guide\'s last screen in the desktop app', () => {
  it('says that closing the window leaves Job Radar on, and where to stop it', () => {
    assert.equal(closeNote(app(true)),
      'Chiudere la finestra non spegne Job Radar: resta acceso e parte da solo quando accendi il computer. '
      + 'Lo spegni da Impostazioni → «App sul computer».');
    assert.doesNotMatch(closeNote(app(false))!, /accendi il computer/);
    assert.equal(closeNote(null), null, 'a member, or not the desktop app');
  });
});
