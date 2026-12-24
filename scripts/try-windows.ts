// Exploration (this branch only): a published installer, installed and used on a GitHub Windows machine
//   node scripts/try-windows.ts fresh|update <installer.exe> <version> [new version]
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';

const [what, installer, version, newer] = process.argv.slice(2) as [string, string, string, string?];
const OUT = join(process.cwd(), 'out');
mkdirSync(OUT, { recursive: true });
const HOME = join(process.env.APPDATA!, 'io.github.m-bonanno.job-radar');
const LOCAL = join(process.env.LOCALAPPDATA!, 'io.github.m-bonanno.job-radar');
const DIR = join(process.env.LOCALAPPDATA!, 'Job Radar');
const EXE = join(DIR, 'job-radar.exe');
const LOG = join(LOCAL, 'logs', 'server.log');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const say = (s: string) => { const l = `[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`; console.log(l); appendFileSync(join(OUT, 'diario.txt'), l + '\n'); };
let bad = 0;
const check = (name: string, ok: unknown, more = '') => { if (!ok) bad++; say(`${ok ? 'ok ' : 'NO '} ${name}${more ? ` — ${more}` : ''}`); };
const ps = (c: string) => { try { return execFileSync('pwsh', ['-NoProfile', '-Command', c], { encoding: 'utf8', timeout: 60000 }).trim(); } catch (e) { return `ERR ${(e as Error).message.slice(0, 300)}`; } };
const port = () => new Promise<boolean>((r) => { const s = createConnection(4317, '127.0.0.1', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); });
const until = async (f: () => unknown, ms: number, step = 250) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(step)) if (await f()) return true; return false; };
let shots = 0;
const screen = (name: string) => ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $i.Save('${join(OUT, `${String(++shots).padStart(2, '0')}-schermo-${name}.png`)}')`);
const running = () => ps(`Get-CimInstance Win32_Process | ? { $_.Name -like 'job-radar*' } | % { "$($_.Name) $($_.ProcessId) $($_.CommandLine)" }`);
const fileVersion = () => ps(`(Get-Item '${EXE}').VersionInfo.FileVersion`);
const tree = (dir: string, deep = 2, pad = ''): string => !existsSync(dir) ? `${pad}(manca ${dir})\n` : readdirSync(dir, { withFileTypes: true }).map((e) => `${pad}${e.name}${e.isDirectory() ? '\\' : ` ${statSync(join(dir, e.name)).size}`}\n${e.isDirectory() && deep > 1 ? tree(join(dir, e.name), deep - 1, pad + '  ') : ''}`).join('');

async function page() {
  let ws: WebSocket | undefined; let n = 0; const wait = new Map<number, (v: any) => void>(); const logs: string[] = [];
  const found = await until(async () => {
    try {
      const list = await (await fetch('http://127.0.0.1:9333/json/list')).json() as { url: string; type: string; webSocketDebuggerUrl: string }[];
      const t = list.find((x) => x.type === 'page' && x.url.startsWith('http://127.0.0.1:4317'));
      if (!t) return false;
      ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => { ws!.onopen = r; }); return true;
    } catch { return false; }
  }, 25000);
  if (!found) {
    say(`aggancio: ${await fetch('http://127.0.0.1:9333/json/list').then((r) => r.text(), (e) => String(e.cause ?? e))}`);
    say(`webview:\n${ps("Get-CimInstance Win32_Process | ? { $_.Name -like 'msedgewebview2*' } | % CommandLine | Select -First 2")}`);
    return null;
  }
  ws!.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.id) { wait.get(m.id)?.(m); wait.delete(m.id); } else if (m.method === 'Runtime.exceptionThrown') logs.push(`EXC ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`.slice(0, 500)); else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) logs.push(`${m.params.type} ${m.params.args.map((a: any) => a.value ?? a.description).join(' ')}`.slice(0, 500)); else if (m.method === 'Log.entryAdded') logs.push(`${m.params.entry.level} ${m.params.entry.text} ${m.params.entry.url ?? ''}`.slice(0, 400)); };
  const send = (method: string, params = {}) => new Promise<any>((r) => { const id = ++n; const late = setTimeout(() => r({ error: 'late' }), 60000); wait.set(id, (v) => { clearTimeout(late); r(v); }); ws!.send(JSON.stringify({ id, method, params })); });
  const run = async (expression: string) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }); return r.error ? `ERR ${JSON.stringify(r.error)}` : r.result.exceptionDetails ? `ERR ${r.result.exceptionDetails.exception?.description}` : r.result.result.value; };
  for (const d of ['Page', 'Runtime', 'Log']) await send(`${d}.enable`);
  const shot = async (name: string) => { const r = await send('Page.captureScreenshot', { format: 'png' }); if (r.result) writeFileSync(join(OUT, `${String(++shots).padStart(2, '0')}-app-${name}.png`), Buffer.from(r.result.data, 'base64')); };
  const text = () => run(`document.body.innerText.replace(/\\n+/g,' | ').slice(0,900)`);
  // A click on what reads so, as a person finds it
  const press = (words: string) => run(`(()=>{const e=[...document.querySelectorAll('button,a,[role=tab],[role=menuitem]')].find(b=>b.offsetParent&&(b.innerText||b.getAttribute('aria-label')||'').trim().startsWith(${JSON.stringify(words)}));if(!e)return false;e.click();return true})()`);
  const type = async (label: string, value: string) => { const ok = await run(`(()=>{const want=${JSON.stringify(label)};const l=[...document.querySelectorAll('label')].find(x=>x.innerText.trim().startsWith(want));const i=l&&(l.control||l.parentElement.querySelector('input'))||[...document.querySelectorAll('input,textarea')].find(x=>x.offsetParent&&[x.placeholder,x.getAttribute('aria-label')].some(t=>(t||'').startsWith(want)));if(!i)return false;i.focus();return true})()`); if (ok === true) await send('Input.insertText', { text: value }); return ok; };
  const enter = async () => { for (const t of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type: t, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(t === 'keyDown' ? { text: '\r' } : {}) }); };
  const call = (method: string, path: string, body?: unknown) => run(`fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},${body === undefined ? '' : `headers:{'Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}`}}).then(async r=>r.status+' '+(await r.text()).slice(0,1500))`);
  return { send, run, shot, text, press, type, enter, call, logs, close: () => ws!.close() };
}

function pdf(lines: string[]) {
  const body = `BT /F1 12 Tf 60 760 Td 16 TL ${lines.map((l) => `(${l}) Tj T*`).join(' ')} ET`;
  const parts = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${body.length} >>\nstream\n${body}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let s = '%PDF-1.4\n'; const at: number[] = [];
  parts.forEach((p, i) => { at.push(s.length); s += `${i + 1} 0 obj\n${p}\nendobj\n`; });
  const x = s.length;
  s += `xref\n0 6\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(s, 'latin1').toString('base64');
}

// The app sets its own WebView2 arguments: the policy adds the port to them, whoever sets them
ps(`New-Item 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments' -Force | New-ItemProperty -Name 'job-radar.exe' -Value '--remote-debugging-port=9333 --remote-allow-origins=*' -Force`);
const open = (args: string[] = []) => spawn(EXE, args, { detached: true, stdio: 'ignore', env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9333 --remote-allow-origins=*' } }).unref();

say(`Windows: ${ps('(Get-CimInstance Win32_OperatingSystem).Caption + " " + (Get-CimInstance Win32_OperatingSystem).Version')}`);
say(`firma dell'installatore: ${ps(`(Get-AuthenticodeSignature '${installer}').Status`)}`);
let at = Date.now();
execFileSync(installer, ['/S'], { timeout: 240000 });
await until(() => existsSync(EXE), 60000);
check('installato', existsSync(EXE), `${((Date.now() - at) / 1000).toFixed(1)} s, ${fileVersion()}`);
writeFileSync(join(OUT, 'installato.txt'), tree(DIR, 3));
say(`collegamenti: ${ps(`Get-ChildItem "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs","$env:USERPROFILE\\Desktop" -Recurse -Filter '*Radar*' | % FullName`)}`);
if (what === 'fresh') { mkdirSync(HOME, { recursive: true }); writeFileSync(join(HOME, '.env'), 'FREEHIRE_ENABLED=false\r\nNOMINATIM_ENABLED=false\r\nUPDATE_CHECK=false\r\n'); }

at = Date.now();
open();
await sleep(1200); screen('avvio');
check('il server risponde', await until(port, 90000), `${((Date.now() - at) / 1000).toFixed(1)} s`);
let p = await page();
check('la finestra mostra la pagina', p, `${((Date.now() - at) / 1000).toFixed(1)} s`);
await sleep(2500); screen('aperta');
say(`processi:\n${running()}`);
const run = () => ps(`'HKCU','HKLM' | % { "$_ " + (Get-ItemProperty "$($_):\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" -ErrorAction SilentlyContinue).'Job Radar' + (Get-ItemProperty "$($_):\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" -ErrorAction SilentlyContinue).'job-radar' }`);
say(`avvio con il computer: ${run()}`);

if (p && what === 'fresh') {
  say(`marca: ${await p.run('document.documentElement.dataset.desktop')} · ${await p.run('innerWidth+"x"+innerHeight+" @"+devicePixelRatio+" "+document.fonts.size+" font"')}`);
  await p.shot('benvenuto'); say(`testo: ${await p.text()}`);
  check('nome', await p.type('Nome di chi', "Nicolò D'Àmico") === true);
  check('paese', await p.type('Città o paese', 'Bologna') === true);
  check('lavoro', await p.type('es. segreteria', 'impiegato') === true); await p.enter(); await sleep(300);
  await p.shot('modulo');
  say(`crea: ${await p.run(`(()=>{const b=document.querySelector('button[type=submit]');b.click();return b.innerText})()`)}`);
  await sleep(4000); await p.shot('primi-passi-1'); say(`testo: ${await p.text()}`);
  const profiles = await p.call('GET', '/api/profiles'); say(`profili: ${profiles.slice(0, 300)}`);
  const id = /"id":"([^"]+)"/.exec(profiles)?.[1] ?? '';
  check('profilo creato', id);
  say(`CV: ${(await p.call('POST', `/api/profiles/${id}/cv`, { fileName: 'Curriculum Nicolò (è).pdf', data: pdf(['Nicolo Damico', 'Impiegato amministrativo a Bologna dal 2018', 'Fatturazione, prima nota, Excel, inglese B2', 'Diploma di ragioneria, Istituto Tecnico, 2012', 'Contabilita clienti e fornitori, segreteria, centralino e archivio']) })).slice(-260)}`);
  await sleep(1500); await p.shot('cv');
  for (let i = 2; i < 7; i++) { const ok = await p.press('Avanti') === true || await p.press('Salta') === true; await sleep(1500); await p.shot(`primi-passi-${i}`); say(`passo ${i} (${ok}): ${(await p.text()).slice(0, 700)}`); if (!ok) break; }
  await p.press('Vai agli annunci'); await sleep(1500); await p.shot('annunci'); say(`testo: ${await p.text()}`);
  // A posting added by hand, no AI: rules, pay, list
  await p.press('Aggiungi'); await sleep(1200); await p.shot('aggiungi');
  say(`campi: ${await p.run(`[...document.querySelectorAll('input,textarea')].filter(x=>x.offsetParent).map(x=>x.tagName+':'+(x.placeholder||x.getAttribute('aria-label')||x.name)).join(' | ')`)}`);
  await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(600);
  say(`stato: ${(await p.call('GET', '/api/status')).slice(0, 1500)}`);
  for (const [tab, name] of [['Impostazioni', 'impostazioni'], ['Stato', 'stato'], ['Profilo', 'profilo']]) { say(`${tab}: ${await p.press(tab)}`); await sleep(1500); await p.shot(name); }
  screen('uso');
  check('cartella dei dati aperta', (await p.call('POST', '/api/desktop/open', { folder: 'data' })).startsWith('200')); await sleep(3000); screen('cartella');
  say(`finestre: ${ps(`(New-Object -ComObject Shell.Application).Windows() | % { $_.LocationURL }`)}`);
  // Close hides, a second launch shows it again
  open(); await sleep(2500); check('una copia sola', running().split('\n').filter((l) => l.startsWith('job-radar.exe')).length === 1);
  say(`errori nella pagina: ${JSON.stringify([...new Set(p.logs)], null, 1)}`);
  check('si spegne', (await p.call('POST', '/api/desktop/quit')).startsWith('200')); p.close();
  check('niente resta acceso', await until(async () => !(await port()) && !running(), 20000), running());
  // Again, on the data just made
  at = Date.now(); open(); p = await page(); check('si riapre', p, `${((Date.now() - at) / 1000).toFixed(1)} s`);
  if (p) { await sleep(2500); check('il profilo c\'è ancora', (await p.call('GET', '/api/profiles')).includes('Nicol')); await p.shot('riaperta'); await p.call('POST', '/api/desktop/quit'); p.close(); }
  await until(async () => !(await port()) && !running(), 20000);
}
if (p && what === 'update') {
  say(`.env scritto:\n${existsSync(join(HOME, '.env')) ? readFileSync(join(HOME, '.env'), 'utf8').slice(0, 200) : 'MANCA'}`);
  // No searches from here: the source off before there is a profile
  const off = await p.call('PUT', '/api/settings', { freehireEnabled: false }); check('fonte spenta', off.startsWith('200'), off.slice(0, 80));
  if (off.startsWith('200')) say(`profilo: ${(await p.call('POST', '/api/profiles', { name: 'Prova', town: 'Bologna', queries: ['impiegato'] })).slice(0, 200)}`);
  say(`controllo: ${await p.call('POST', '/api/update/check')}`);
  await p.shot('prima'); at = Date.now();
  say(`aggiorna: ${await p.call('POST', '/api/update/install')}`);
  for (let i = 0; i < 4; i++) { await sleep(2500); screen(`aggiorna-${i}`); }
  p.close();
  check('versione nuova', await until(() => fileVersion().startsWith(newer!), 180000, 3000), `${fileVersion()} in ${((Date.now() - at) / 1000).toFixed(0)} s`);
  check('si riapre da sola', await until(async () => (await port()) && running().includes('job-radar.exe'), 90000, 1000), `${((Date.now() - at) / 1000).toFixed(0)} s`);
  await sleep(5000); screen('dopo'); say(`processi:\n${running()}`);
  const again = await Promise.race([page(), sleep(15000).then(() => null)]);
  if (again) { say(`stato: ${(await again.call('GET', '/api/status')).slice(0, 400)}`); check('il profilo c\'è ancora', (await again.call('GET', '/api/profiles')).includes('Prova')); await again.shot('dopo'); await again.call('POST', '/api/desktop/quit'); again.close(); }
  else ps(`Stop-Process -Name job-radar -Force`);
  await sleep(4000);
}
writeFileSync(join(OUT, 'dati.txt'), `${HOME}\n${tree(HOME, 3)}\n${LOCAL}\n${tree(LOCAL, 2)}`);
if (existsSync(LOG)) writeFileSync(join(OUT, 'server.log'), readFileSync(LOG));
const un = join(DIR, 'uninstall.exe');
check('c\'è il disinstallatore', existsSync(un));
if (existsSync(un)) { execFileSync(un, ['/S'], { timeout: 60000 }); check('disinstallato', await until(() => !existsSync(EXE), 40000)); await sleep(2000); say(`resta nella cartella dell'app: ${existsSync(DIR) ? tree(DIR, 2) : 'niente'}`); check('i dati restano', existsSync(join(HOME, 'data'))); say(`avvio con il computer dopo: ${run()}`); }
say(`${bad} controlli non passati`);
process.exit(0);
