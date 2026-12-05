import assert from 'node:assert/strict';
import { register } from 'node:module';
import { afterEach, describe, it } from 'node:test';
import { load } from 'cheerio';
import { buttonLabel, desktopOf, drawsButtons, isMaximized, windowAction, type Desktop } from '../src/lib/desktopWindow.ts';

// The desktop app's window (#113), whose title bar is the page's header: which system the app marked the page with,
// the window's buttons on Windows and Linux (lib/desktopWindow.ts), and the buttons rendered to HTML (tsx-loader.ts)
register('./tsx-loader.ts', import.meta.url);

/** Tauri's IPC as the app puts it in its window's pages: records each call and answers with `reply` */
function inTheApp(reply: (cmd: string) => unknown): string[] {
  const calls: string[] = [];
  Object.defineProperty(globalThis, '__TAURI_INTERNALS__', {
    value: { invoke: async (cmd: string) => { calls.push(cmd); return reply(cmd); } },
    configurable: true,
  });
  return calls;
}
afterEach(() => Reflect.deleteProperty(globalThis, '__TAURI_INTERNALS__'));

describe('the page in the desktop app', () => {
  it('knows the system from the mark the app puts on it, and nothing in a browser', () => {
    assert.equal(desktopOf({ dataset: { desktop: 'mac' } }), 'mac');
    assert.equal(desktopOf({ dataset: { desktop: 'windows' } }), 'windows');
    assert.equal(desktopOf({ dataset: { desktop: 'linux' } }), 'linux');
    assert.equal(desktopOf({ dataset: {} }), null);
    assert.equal(desktopOf({ dataset: { desktop: 'android' } }), null);
  });

  it('draws the window buttons on Windows and Linux; a Mac keeps its own', () => {
    assert.equal(drawsButtons('windows'), true);
    assert.equal(drawsButtons('linux'), true);
    assert.equal(drawsButtons('mac'), false);
    assert.equal(drawsButtons(null), false);
  });

  it('names the buttons as the systems do, in Italian', () => {
    assert.equal(buttonLabel('minimize', false), 'Riduci a icona');
    assert.equal(buttonLabel('toggle_maximize', false), 'Ingrandisci');
    assert.equal(buttonLabel('toggle_maximize', true), 'Ripristina');
    assert.equal(buttonLabel('close', true), 'Chiudi');
  });
});

describe('the window buttons', () => {
  it('ask the app for the window commands it allows the page', async () => {
    const calls = inTheApp(() => null);
    await windowAction('minimize');
    await windowAction('toggle_maximize');
    await windowAction('close');
    assert.deepEqual(calls, ['plugin:window|minimize', 'plugin:window|toggle_maximize', 'plugin:window|close']);
  });

  it('learn whether the window fills the screen', async () => {
    inTheApp(() => true);
    assert.equal(await isMaximized(), true);
    inTheApp(() => false);
    assert.equal(await isMaximized(), false);
  });

  it('do nothing, and break nothing, when the app refuses or the page is in a browser', async () => {
    inTheApp(() => {
      throw new Error('not allowed');
    });
    await windowAction('close');
    assert.equal(await isMaximized(), false);
    Reflect.deleteProperty(globalThis, '__TAURI_INTERNALS__');
    await windowAction('minimize');
    assert.equal(await isMaximized(), false);
  });

  async function rendered(desktop: Desktop | null) {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const path = new URL('../src/components/WindowControls.tsx', import.meta.url).href;
    const { WindowControls } = await import(path) as { WindowControls: (p: { desktop: Desktop | null }) => null };
    return renderToStaticMarkup(createElement(WindowControls, { desktop }));
  }

  it('are three buttons with their names on Windows and Linux, none on a Mac or in a browser', async () => {
    for (const desktop of ['windows', 'linux'] as const) {
      const $ = load(await rendered(desktop));
      const buttons = $('.window-controls button');
      const names = buttons.map((_, b) => $(b).attr('aria-label')).get();
      assert.deepEqual(names, ['Riduci a icona', 'Ingrandisci', 'Chiudi']);
      // Real buttons (keyboard, screen readers), which Tauri's drag region leaves clickable; the name as tooltip too
      buttons.each((_, b) => {
        assert.equal($(b).attr('type'), 'button');
        assert.equal($(b).attr('title'), $(b).attr('aria-label'));
        assert.equal($(b).find('svg').attr('aria-hidden'), 'true');
      });
    }
    assert.equal(await rendered('mac'), '');
    assert.equal(await rendered(null), '');
  });
});
