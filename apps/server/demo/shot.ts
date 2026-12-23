// node apps/server/demo/shot.ts <url> <out.png> <width,height> <selector> [clip|plain] [marks] [open]
//
// One screenshot for scripts/screenshots.sh, through Chrome's DevTools protocol (CHROME: its path): waits
// until <selector> is on the page, then shoots the window or, with "clip", that element wherever it is (Chrome's own
// --screenshot comes out blank once the page has scrolled); "plain" is the window at its own size, nothing added.
// [marks]: selectors inside the element, separated by ";", that get the numbers 1, 2, 3… of the README's legend.
// [open]: the words of a button pressed first, for a part of the page that is closed.
// LOOK: the theme to open the app in (apps/web/src/lib/theme.ts); without it, the first one.
// A new browser profile each time, next to <out.png> (a sandboxed Chrome may only write in some folders), deleted
// after.

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const [url, out, size, selector, clip, marks = '', open = ''] = process.argv.slice(2);
const [width, height] = (size ?? '').split(',').map(Number);
if (!url || !out || !width || !height || !selector) {
  console.error('Uso: node apps/server/demo/shot.ts <url> <file.png> <larghezza,altezza> <selettore> [clip|plain] [numeri] [da aprire]');
  process.exit(1);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const profile = mkdtempSync(join(dirname(resolve(out)), 'chrome-'));
const chrome = spawn(process.env.CHROME ?? 'google-chrome', [
  '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-component-update',
  '--disable-background-networking', '--disable-sync', '--hide-scrollbars', '--disable-gpu', `--user-data-dir=${profile}`,
  // A mouse, as on a computer: without one the page shows what a pointer would bring up
  '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
  `--window-size=${width},${height}`, '--remote-debugging-port=0', 'about:blank',
], { stdio: 'ignore' });
const done = (code: number) => {
  chrome.kill();
  // Chrome may still be writing in its profile for a moment
  setTimeout(() => {
    rmSync(profile, { recursive: true, force: true });
    process.exit(code);
  }, 300);
};

try {
  // Chrome writes the port it chose in the profile
  let port = '';
  for (let i = 0; i < 100 && !port; i++) {
    try {
      port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]!;
    } catch {
      await sleep(100);
    }
  }
  if (!port) throw new Error('Chrome did not start');
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`)
    .then((r) => r.json() as Promise<{ type: string; webSocketDebuggerUrl: string }[]>);
  const page = targets.find((t) => t.type === 'page');
  if (!page) throw new Error('no page in Chrome');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  ws.onmessage = (e) => {
    const msg = JSON.parse(String(e.data)) as { id?: number; result?: unknown; error?: { message: string } };
    const w = msg.id === undefined ? undefined : waiting.get(msg.id);
    if (!w) return;
    waiting.delete(msg.id!);
    if (msg.error) w.reject(new Error(msg.error.message));
    else w.resolve(msg.result);
  };
  let last = 0;
  const send = <T>(method: string, params: object = {}) => new Promise<T>((resolve, reject) => {
    const id = ++last;
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async <T>(expression: string) => {
    const { result, exceptionDetails: wrong } = await send<{ result: { value: T }; exceptionDetails?: { exception?: { description?: string } } }>(
      'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (wrong) throw new Error(wrong.exception?.description ?? expression);
    return result.value;
  };

  // Twice the pixels: sharp once enlarged
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: clip === 'plain' ? 1 : 2, mobile: false });
  if (process.env.LOOK) {
    await send('Page.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('job-radar:look', '${process.env.LOOK}')` });
  }
  await send('Page.navigate', { url });
  const sel = JSON.stringify(selector);
  let found = false;
  for (let i = 0; i < 100 && !found; i++) {
    found = await evaluate<boolean>(`document.readyState === 'complete' && document.querySelector(${sel}) !== null`)
      .catch(() => false);
    if (!found) await sleep(100);
  }
  if (!found) throw new Error(`${selector} not found on ${url}`);
  // No scrollbar here: without this, the room the page keeps for it is an empty strip on the right
  await evaluate(`document.documentElement.style.scrollbarGutter = 'auto'`);
  // The fonts, then what the page still asks for (a posting's details): a moment to settle
  await evaluate('document.fonts.ready.then(() => true)');
  await sleep(1500);
  if (open) {
    await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes(${JSON.stringify(open)})).click()`);
    await sleep(500);
  }

  // The numbers, each on the left of its part's first line, in a blue the app doesn't have: not a part of it. A part right
  // after other words moves a little to make room
  await evaluate(`${JSON.stringify(marks.split(';').filter(Boolean))}.forEach((part, i) => {
    const el = document.querySelector(${sel}).querySelector(part);
    if (!el) throw new Error('nothing to number ' + (i + 1) + ': ' + part);
    const before = el.previousElementSibling?.getBoundingClientRect();
    if (before && before.bottom > el.getBoundingClientRect().top && before.right > el.getBoundingClientRect().left - 23) el.style.marginLeft = '26px';
    const b = el.getBoundingClientRect();
    const mark = document.body.appendChild(document.createElement('b'));
    mark.textContent = i + 1;
    mark.style.cssText = 'position: absolute; z-index: 99; width: 20px; height: 20px; border-radius: 50%; background: #0969da; '
      + 'color: #fff; font: 700 12px/20px sans-serif; text-align: center; '
      + 'left: ' + Math.max(b.left + scrollX - 23, 2) + 'px; top: ' + (b.top + scrollY + Math.min(b.height, 26) / 2 - 10) + 'px';
  })`);

  const area = clip === 'clip'
    ? await evaluate<{ x: number; y: number; width: number; height: number }>(`(() => {
        const el = document.querySelector(${sel});
        const b = el.getBoundingClientRect();
        // The first numbered part may be over the box (a folder's tab)
        const top = Math.min(b.top, el.querySelector(${JSON.stringify(marks.split(';')[0] || '*')}).getBoundingClientRect().top);
        // The numbers stick out on the left; above and below, less than the gap between two cards
        const [padX, padY] = ${marks ? '[16, 8]' : '[1, 1]'};
        // The open posting scrolls in its pane (.reader): cut where that ends, the rest isn't drawn
        const bottom = Math.min(b.bottom + padY, el.closest('.reader')?.getBoundingClientRect().bottom ?? Infinity);
        return { x: b.left + scrollX - padX, y: top + scrollY - padY, width: b.width + 2 * padX, height: bottom - top + padY };
      })()`)
    : undefined;
  // A whole window gets a thin edge: its white top would melt into a white page
  if (!clip) {
    await evaluate(`document.body.appendChild(document.createElement('div')).style.cssText =
      'position: fixed; inset: 0; z-index: 99; border: 1px solid rgb(128 128 128 / .45); pointer-events: none'`);
  }
  const shot = await send<{ data: string }>('Page.captureScreenshot', {
    format: 'png', ...(area ? { clip: { ...area, scale: 1 }, captureBeyondViewport: true } : {}),
  });
  writeFileSync(out, Buffer.from(shot.data, 'base64'));
  ws.close();
  done(0);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  done(1);
}
