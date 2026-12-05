import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { DesktopApp } from '../src/api.ts';
import { closeNote } from '../src/lib/firstSteps.ts';

// Impostazioni → «App sul computer» (#163), in the desktop app's window: «Avvia con il computer» as the app said, and
// «Spegni Job Radar», since closing the window only hides it (settings/DesktopApp.tsx)
register('./tsx-loader.ts', import.meta.url);

async function section(desktop: DesktopApp) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { DesktopAppSettings } = await import('../src/settings/DesktopApp.tsx');
  return load(renderToStaticMarkup(createElement(DesktopAppSettings, { desktop })));
}

describe('«App sul computer» in Impostazioni', () => {
  it('says that closing the window leaves Job Radar on', async () => {
    const $ = await section({ startsWithComputer: true });
    assert.equal($('#app h2').text(), 'App sul computer');
    assert.match($('#app > p.hint').text(), /Chiudere la finestra non spegne Job Radar/);
  });

  it('ticks «Avvia con il computer» as the app said, and waits for it before it said', async () => {
    const on = await section({ startsWithComputer: true });
    const box = on('label.check:contains("Avvia con il computer") input[type=checkbox]');
    assert.equal(box.length, 1);
    assert.equal(box.prop('checked'), true);
    assert.equal(box.prop('disabled'), false);
    const off = (await section({ startsWithComputer: false }))('input[type=checkbox]');
    assert.equal(off.prop('checked'), false);
    const unknown = (await section({ startsWithComputer: null }))('input[type=checkbox]');
    assert.equal(unknown.prop('disabled'), true);
  });

  it('has «Spegni Job Radar», which asks first', async () => {
    const $ = await section({ startsWithComputer: false });
    const button = $('button:contains("Spegni Job Radar")');
    assert.equal(button.length, 1);
    assert.equal($('dialog').length, 0, 'the question only once pressed');
    assert.match($('#app').text(), /Come «Esci» nel menu della sua icona/);
  });

  it('opens the data folder, where the .env explains the advanced settings', async () => {
    const $ = await section({ startsWithComputer: true });
    assert.equal($('button:contains("Apri la cartella dei dati")').length, 1);
    assert.match($('#app').text(), /file \.env delle impostazioni\s+avanzate/);
  });
});

describe('the guide\'s last screen in the desktop app', () => {
  it('says that closing the window leaves Job Radar on, and where to stop it', () => {
    assert.equal(closeNote({ startsWithComputer: true }),
      'Chiudere la finestra non spegne Job Radar: resta acceso e parte da solo quando accendi il computer. '
      + 'Lo spegni da Impostazioni → «App sul computer».');
    assert.doesNotMatch(closeNote({ startsWithComputer: false })!, /accendi il computer/);
    assert.equal(closeNote(null), null, 'a member, or not the desktop app');
  });
});
