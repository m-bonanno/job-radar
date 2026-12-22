// node apps/server/demo/shot.ts <url> <out.png> <width,height> <selector> [clip]
//
// One screenshot for scripts/screenshots.sh, through Chrome's DevTools protocol (CHROME: its path): waits
// until <selector> is on the page, then shoots the window or, with "clip", that element and a margin wherever
// it is (Chrome's own --screenshot comes out blank once the page has scrolled). A new browser profile each
// time, next to <out.png> (a sandboxed Chrome may only write in some folders), deleted after.

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const [url, out, size, selector, clip] = process.argv.slice(2);
const [width, height] = (size ?? '').split(',').map(Number);
if (!url || !out || !width || !height || !selector) {
  console.error('Uso: node apps/server/demo/shot.ts <url> <file.png> <larghezza,altezza> <selettore> [clip]');
  process.exit(1);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const profile = mkdtempSync(join(dirname(resolve(out)), 'chrome-'));
const chrome = spawn(process.env.CHROME ?? 'google-chrome', [
  '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-component-update',
  '--disable-background-networking', '--disable-sync', '--hide-scrollbars', '--disable-gpu', `--user-data-dir=${profile}`,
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
  const evaluate = async <T>(expression: string) =>
    (await send<{ result: { value: T } }>('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;

  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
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

  const area = clip === 'clip'
    ? await evaluate<{ x: number; y: number; width: number; height: number }>(`(() => {
        const b = document.querySelector(${sel}).getBoundingClientRect();
        const pad = 8; // under the gap between two cards
        const x = Math.max(b.left + scrollX - pad, 0);
        const y = Math.max(b.top + scrollY - pad, 0);
        return { x, y, width: b.width + 2 * pad, height: b.height + 2 * pad };
      })()`)
    : undefined;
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
