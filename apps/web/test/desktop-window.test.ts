import assert from 'node:assert/strict';
import { register } from 'node:module';
import { afterEach, describe, it } from 'node:test';
import { load } from 'cheerio';
import {
  buttonLabel, desktopOf, drawsButtons, isMaximized, pageKey, pageScroller, scrollByKeys, windowAction, type Desktop,
} from '../src/lib/desktopWindow.ts';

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

describe('the box under the header (#163)', () => {
  const box = { clientHeight: 600, scrollHeight: 3000 };
  const document = (desktop: string | undefined, withBox: boolean) => ({
    documentElement: { dataset: { desktop } } as unknown as HTMLElement,
    scrollingElement: 'the document' as unknown as Element,
    querySelector: (selector: string) => (withBox && selector === '#root > .scroller' ? box : null) as Element | null,
  });

  it('is what scrolls the page in the app\'s window; in a browser and on «Chi sei?» the document scrolls', () => {
    assert.equal(pageScroller(document('windows', true)), box);
    assert.equal(pageScroller(document('mac', true)), box);
    assert.equal(pageScroller(document(undefined, true)), 'the document');
    assert.equal(pageScroller(document('linux', false)), 'the document');
  });

  const key = (k: string, more: Partial<{ shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }> = {}) =>
    ({ key: k, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...more });

  it('gets the keys of a page pressed on nothing: a screen less a line, a line, the top and the end', () => {
    assert.deepEqual(pageKey(key('PageDown'), 'nothing', box), { by: 560 });
    assert.deepEqual(pageKey(key('PageUp'), 'nothing', box), { by: -560 });
    assert.deepEqual(pageKey(key(' '), 'nothing', box), { by: 560 });
    assert.deepEqual(pageKey(key(' ', { shiftKey: true }), 'nothing', box), { by: -560 });
    assert.deepEqual(pageKey(key('ArrowDown'), 'nothing', box), { by: 40 });
    assert.deepEqual(pageKey(key('ArrowUp'), 'nothing', box), { by: -40 });
    assert.deepEqual(pageKey(key('Home'), 'nothing', box), { top: 0 });
    assert.deepEqual(pageKey(key('End'), 'nothing', box), { top: 3000 });
    assert.equal(pageKey(key('a'), 'nothing', box), null);
    assert.equal(pageKey(key('Tab'), 'nothing', box), null);
  });

  it('gets only Pagina giù/su from the header, whose buttons and menu keep Spazio and the arrows', () => {
    assert.deepEqual(pageKey(key('PageDown'), 'header', box), { by: 560 });
    assert.deepEqual(pageKey(key('PageUp'), 'header', box), { by: -560 });
    for (const k of [' ', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter']) assert.equal(pageKey(key(k), 'header', box), null, k);
  });

  it('leaves the shortcuts with Ctrl, Alt or Cmd to the browser and the system', () => {
    assert.equal(pageKey(key('End', { ctrlKey: true }), 'nothing', box), null);
    assert.equal(pageKey(key('ArrowDown', { altKey: true }), 'nothing', box), null);
    assert.equal(pageKey(key('PageDown', { metaKey: true }), 'header', box), null);
  });

  /** A page with the header's tab, the profile's menu in it and a card's button in the box, and its key listener */
  function page(desktop: string | undefined) {
    const moves: unknown[] = [];
    const scroller = {
      ...box, scrollBy: (o: unknown) => moves.push(['by', o]), scrollTo: (o: unknown) => moves.push(['to', o]),
    };
    const inside = (places: string[]) => ({ closest: (s: string) => places.some((p) => s.includes(p)) || null });
    const body = {};
    let listener: ((e: KeyboardEvent) => void) | undefined;
    const doc = {
      body, documentElement: { dataset: { desktop } },
      querySelector: (s: string) => (s === '#root > .scroller' ? scroller : null),
      addEventListener: (_: string, fn: (e: KeyboardEvent) => void) => { listener = fn; },
      removeEventListener: () => { listener = undefined; },
    } as unknown as Document;
    const stop = scrollByKeys(doc);
    const press = (k: string, target: object) => {
      let prevented = false;
      listener?.({ ...key(k), target, defaultPrevented: false, preventDefault: () => { prevented = true; } } as unknown as KeyboardEvent);
      return prevented;
    };
    return { moves, stop, press, body, tab: inside(['.topbar']), field: inside(['.topbar', 'input']), card: inside([]) };
  }

  it('scrolls by keys in the app\'s window, from nothing and the header, not from a field or the box itself', () => {
    const p = page('windows');
    assert.equal(p.press('PageDown', p.body), true);
    assert.equal(p.press('End', p.body), true);
    assert.equal(p.press('PageUp', p.tab), true);
    assert.deepEqual(p.moves, [['by', { top: 560, behavior: 'smooth' }], ['to', { top: 3000, behavior: 'smooth' }],
      ['by', { top: -560, behavior: 'smooth' }]]);
    // The box scrolls by itself once the focus is in it; a field's keys are the field's; the header's Spazio its button's
    assert.equal(p.press('PageDown', p.card), false);
    assert.equal(p.press('PageDown', p.field), false);
    assert.equal(p.press(' ', p.tab), false);
    assert.equal(p.moves.length, 3);
    p.stop();
    assert.equal(p.press('PageDown', p.body), false);
  });

  it('does nothing in a browser, where the page scrolls as a whole', () => {
    const p = page(undefined);
    assert.equal(p.press('PageDown', p.body), false);
    assert.deepEqual(p.moves, []);
  });
});
