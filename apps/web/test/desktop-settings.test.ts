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
  const { renderToStaticMarkup } = await import('./markup.ts');
  const { DesktopAppSettings } = await import('../src/settings/DesktopApp.tsx');
  return load(renderToStaticMarkup(createElement(DesktopAppSettings, { desktop })));
}

describe('«App sul computer» in Impostazioni', () => {
  it('says that closing the window leaves Job Radar on', async () => {
    const $ = await section(app(true));
    assert.equal($('#app h2').text(), 'App sul computer');
    assert.match($('#app h2').parent().next('p').text(), /Chiudere la finestra non spegne Job Radar/);
  });

  it('ticks «Avvia con il computer» as the app said, and waits for it before it said', async () => {
    const on = await section(app(true));
    const box = on('label:contains("Avvia con il computer") [role=switch]');
    assert.equal(box.length, 1);
    assert.equal(box.attr('aria-checked'), 'true');
    assert.notEqual(box.attr('aria-disabled'), 'true');
    const off = (await section(app(false)))('[role=switch]');
    assert.equal(off.attr('aria-checked'), 'false');
    const unknown = (await section(app(null)))('[role=switch]');
    assert.equal(unknown.attr('aria-disabled'), 'true');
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
    assert.match($('#app').text(), /file \.env delle impostazioni\s+avanzate \(un.altra porta/);
  });
});

async function phone(desktop: DesktopApp) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('./markup.ts');
  const { PhoneAccess } = await import('../src/settings/DesktopApp.tsx');
  return load(renderToStaticMarkup(createElement(PhoneAccess, { desktop })));
}

describe('«Dal telefono» in the desktop app', () => {
  it('asks for a password of 10 characters at least, without naming a setting or a file', async () => {
    const $ = await phone(app(true));
    const label = $('label:contains("Password per il telefono")');
    const field = $('input');
    assert.equal(label.length, 1);
    assert.equal(field.attr('type'), 'password');
    assert.equal(field.attr('autocomplete'), 'new-password');
    // It can be shown, to check it before the phone asks for it (#248)
    const show = $('button:contains("Mostra")');
    assert.equal(show.attr('aria-pressed'), 'false');
    assert.match($.text(), /Almeno 10 caratteri: il telefono la chiede la prima volta/);
    assert.doesNotMatch($.text(), /UI_PASSWORD|HOST|\.env/);
    // Nothing typed yet and no password set before: nothing to open with
    assert.equal($('button:contains("Apri al telefono")').attr('aria-disabled'), 'true');
    assert.match($.text(), /Job Radar si riavvia per qualche secondo/);
  });

  it('opens with the password set before, which may be kept', async () => {
    const $ = await phone(app(true, { phonePassword: true }));
    assert.notEqual($('button:contains("Apri al telefono")').attr('aria-disabled'), 'true');
    assert.match($.text(), /Lasciala vuota per tenere quella scelta l'altra volta/);
  });

  it('once open, changes the password or closes it again, asked first', async () => {
    const $ = await phone(app(true, { phone: true, phonePassword: true }));
    assert.equal($('label').text(), 'Nuova password per il telefono');
    assert.equal($('button:contains("Apri al telefono")').length, 0);
    assert.equal($('button:contains("Cambia la password")').attr('aria-disabled'), 'true', 'until a new one is typed');
    assert.notEqual($('button:contains("Chiudi l\'accesso dal telefono")').attr('aria-disabled'), 'true');
    assert.equal($('dialog').length, 0, 'the question only once pressed');
    assert.doesNotMatch($.text(), /Lasciala vuota/);
    const { CLOSE_PHONE } = await import('../src/lib/settingsPage.ts');
    assert.equal(CLOSE_PHONE.title, 'Chiudere l\'accesso dal telefono?');
    assert.match(CLOSE_PHONE.text, /Il telefono non potrà più aprire Job Radar finché non lo riapri/);
  });

  it('on Windows says what its firewall asks, and where to allow it after a «no»', async () => {
    assert.doesNotMatch((await phone(app(true))).text(), /Windows/);
    Object.assign(globalThis, { document: { documentElement: { dataset: { desktop: 'windows' } } } });
    try {
      assert.match((await phone(app(true))).text(), /Windows chiede il permesso per «Node\.js JavaScript Runtime».*premi «Consenti»/s);
      const open = (await phone(app(true, { phone: true, phonePassword: true }))).text();
      assert.match(open, /«Consenti app attraverso\s+Windows Firewall».*«job-radar-node\.exe»/s);
      assert.doesNotMatch(open, /Node\.js/);
    } finally {
      delete (globalThis as { document?: unknown }).document;
    }
  });
});

async function household(on: boolean) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('./markup.ts');
  const { HouseholdSwitch } = await import('../src/settings/DesktopApp.tsx');
  return load(renderToStaticMarkup(createElement(HouseholdSwitch, { on })));
}

describe('«Più persone in casa» in the desktop app', () => {
  it('says what turning it on does, and who manages Job Radar after, without naming a setting', async () => {
    const $ = await household(false);
    assert.notEqual($('button:contains("Accendi «Più persone in casa»")').attr('aria-disabled'), 'true');
    assert.match($.text(), /ognuna entra con il proprio nome e, se lo sceglie, un PIN/);
    assert.match($.text(), /Chi lo accende entra per primo, da questo computer: gestisce Job Radar/);
    assert.match($.text(), /Job Radar si riavvia per qualche secondo/);
    assert.doesNotMatch($.text(), /AUTH_MODE|\.env/);
  });

  it('once on, goes back to one person (asked first, in the page)', async () => {
    const $ = await household(true);
    assert.equal($('button:contains("Accendi")').length, 0);
    assert.equal($('button:contains("Torna a una persona sola")').length, 1);
    assert.match($.text(), /Le persone restano qui, per la prossima volta/);
    assert.equal($('[role=dialog], dialog').length, 0, 'the question comes when the button is pressed');
  });

  it('is at the end of «Persone», whose password is the one of «Dal telefono»', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('./markup.ts');
    const { People } = await import('../src/settings/People.tsx');
    const me = { id: 'a1', name: 'Alex Prova', role: 'admin' as const, hasPin: true };
    const $ = load(renderToStaticMarkup(createElement(People, { me, desktop: true })));
    assert.match($.text(), /con la password scelta in «Dal telefono» più il PIN/);
    assert.doesNotMatch($.text(), /UI_PASSWORD/);
    assert.equal($('button:contains("Torna a una persona sola")').length, 1);
    const plain = load(renderToStaticMarkup(createElement(People, { me })));
    assert.equal(plain('button:contains("Torna a una persona sola")').length, 0, 'not outside the desktop app');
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
