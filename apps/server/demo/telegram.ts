// node apps/server/demo/telegram.ts <out.html>
//
// A Telegram channel on a phone, as a static page: an alert the demo would send (messages.ts, with its buttons), for
// scripts/screenshots.sh. Nothing is sent: it only reads the running demo (npm run demo) on :4320 and writes the page.

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { MatchList } from '../../../shared/types.ts';
import { esc, jobKeyboard, jobMessage } from '../src/messages.ts';
import type { Profile } from '../src/types.ts';

const out = process.argv[2];
if (!out) {
  console.error('Uso: node apps/server/demo/telegram.ts <file.html>');
  process.exit(1);
}
const DEMO = process.env.DEMO_URL ?? 'http://127.0.0.1:4320';
const get = async <T>(path: string): Promise<T> => {
  const res = await fetch(`${DEMO}${path}`);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json() as Promise<T>;
};

const profile = (await get<Profile[]>('/api/profiles')).find((p) => p.id === 'demo');
if (!profile) throw new Error('the demo profile is missing: is npm run demo running?');
const { matches } = await get<MatchList>(`/api/matches?profile=${profile.id}`);

const m = matches.find((x) => x.jobId.endsWith(':fit-dental'));
if (!m) throw new Error('fit-dental is not in the demo');

// The time is the mock's own
const post = `
  <article class="post">
    <div class="bubble"><div class="text">${jobMessage(m, profile)}<span class="time">16:05</span></div></div>
    <div class="keys">${jobKeyboard('0', m.userState).inline_keyboard.map((row) =>
      `<div class="row">${row.map((b) => `<span class="key">${esc(b.text)}</span>`).join('')}</div>`).join('')}</div>
  </article>`;

const icon = readFileSync(resolve(import.meta.dirname, '../../web/public/icon.svg'), 'utf8');

writeFileSync(out, `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Job Radar su Telegram (anteprima con dati inventati)</title>
<style>
  :root {
    --bar: #517da2; --bar-text: #fff; --bar-sub: #d6e4f0; --wall: linear-gradient(160deg, #dbe8c8, #b8d0a2);
    --bubble: #fff; --text: #000; --link: #168acd; --time: #8a9aa8; --key: rgba(58, 96, 48, .5); --key-text: #fff;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; }
  body {
    display: flex; flex-direction: column; background: var(--wall); color: var(--text);
    font: 15px/1.38 Roboto, "Noto Sans", "Segoe UI", system-ui, sans-serif;
  }
  .bar { display: flex; align-items: center; gap: 14px; padding: 10px 14px; background: var(--bar); color: var(--bar-text); }
  .bar .back { font-size: 22px; line-height: 1; }
  .bar svg { width: 40px; height: 40px; border-radius: 50%; }
  .bar b { display: block; font-size: 17px; font-weight: 600; }
  .bar small { color: var(--bar-sub); font-size: 13.5px; }
  main { flex: 1; overflow: hidden; display: flex; flex-direction: column; justify-content: flex-end; gap: 10px; padding: 10px 10px 12px; }
  .post { width: 100%; }
  .bubble { display: flow-root; padding: 7px 10px 8px; border-radius: 14px 14px 14px 4px; background: var(--bubble); box-shadow: 0 1px 1px rgba(0, 0, 0, .12); }
  .text { white-space: pre-wrap; overflow-wrap: anywhere; }
  .text a { color: var(--link); text-decoration: none; }
  .time { float: right; margin: 6px 0 -4px 12px; color: var(--time); font-size: 12px; white-space: nowrap; }
  .keys { display: grid; gap: 4px; margin-top: 4px; }
  .row { display: flex; gap: 4px; }
  .key {
    flex: 1; padding: 9px 6px; border-radius: 9px; background: var(--key); color: var(--key-text);
    font-size: 14px; font-weight: 500; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
</style>
</head>
<body>
  <header class="bar"><span class="back" aria-hidden="true">&larr;</span>${icon}<div><b>Job Radar</b><small>1 iscritto</small></div></header>
  <main>${post}
  </main>
</body>
</html>
`);
console.log(out);
