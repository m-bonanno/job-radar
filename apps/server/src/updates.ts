import { createInterface } from 'node:readline';
import type { UpdateInstall, UpdateStatus } from '../../../shared/types.ts';
import { config, PACKAGE, PROJECT_URL, REPOSITORY, SELF_UPDATE, USER_AGENT, VERSION } from './config.ts';
import { getSetting, setSetting } from './db.ts';
import { broadcast } from './events.ts';
import type { Problem } from './health.ts';
import { log } from './log.ts';
import { esc, sendTelegram } from './telegram.ts';
import { localDay, localHour, mondayOf } from './time.ts';

// Is there a newer Job Radar? (#58) Once a day the latest release is asked of GitHub: one request with the project's
// User-Agent and nothing about the person (GitHub sees the computer's internet address, as for any page). Stato shows
// the answer and how to update this copy: the desktop app updates itself with «Aggiorna ora» (#113, below). Once a
// week the technical warnings chat hears of a newer version (without one, the weekly summary gets a line), and a
// month without updating becomes a problem. UPDATE_CHECK=false turns it off.

const HOUR = 3_600_000;
/** After a check that got an answer (a release, or none to be found), the next one */
const CHECK_EVERY_MS = 24 * HOUR;
/** After one that got none (no network, GitHub busy), sooner */
const RETRY_MS = 6 * HOUR;
/** A newer version not installed for this long is a problem */
const BEHIND_MS = 30 * 24 * HOUR;
const TIMEOUT_MS = 15_000;

const RELEASES_API = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;
export const RELEASES_URL = `${PROJECT_URL}/releases`;
/** How to update each kind of install, in the docs */
export const UPDATE_GUIDE_URL = `${PROJECT_URL}/blob/main/docs/install.md#updating`;

const KEY = {
  /** The newest release: { version, publishedAt } */
  latest: 'update:latest',
  /** When it was last asked, and when to ask next */
  checkedAt: 'update:checkedAt',
  next: 'update:next',
  /** Why the last check didn't work ('' when it did) */
  error: 'update:error',
  /** Since when a newer version than this one is out: { current, at } */
  since: 'update:since',
  /** The day the technical warnings chat last heard of a new version */
  told: 'update:told',
} as const;

/** 0.50.0 → [0, 50, 0]; null for anything else ("dev", a tag with a suffix) */
export function parseVersion(v: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Is `latest` a newer release than `current`? Never when either isn't a release number */
export function isNewer(latest: string, current: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

interface Latest {
  version: string;
  publishedAt: string;
}

/** The release in GitHub's answer, or null when it isn't one: only its number and date are kept */
export function readRelease(body: unknown): Latest | null {
  if (!body || typeof body !== 'object') return null;
  const { tag_name: tag, published_at: published } = body as Record<string, unknown>;
  if (typeof tag !== 'string' || !parseVersion(tag)) return null;
  if (typeof published !== 'string' || !Number.isFinite(Date.parse(published))) return null;
  return { version: tag.trim().replace(/^v/, ''), publishedAt: new Date(published).toISOString() };
}

function readJson<T>(key: string): T | null {
  try {
    return JSON.parse(getSetting(key) || 'null') as T | null;
  } catch {
    return null;
  }
}

/** The release notes of a version, on GitHub */
const notesUrl = (version: string) => `${RELEASES_URL}/tag/v${version}`;

/** Asks GitHub for the latest release */
type Ask = (url: string, init: RequestInit) => Promise<Response>;

/** A check is under way (two never overlap) */
let checking = false;

/** Is a check due? Also when the last one looks in the future: the clock was wrong then, or is now */
function due(now: number): boolean {
  const last = Date.parse(getSetting(KEY.checkedAt) ?? '');
  const next = Date.parse(getSetting(KEY.next) ?? '');
  return !Number.isFinite(last) || !Number.isFinite(next) || now >= next || now < last;
}

/** GitHub's answer: the release, or why there is none (Italian) and when to ask again */
async function askGitHub(ask: Ask): Promise<{ latest: Latest } | { error: string; retry: number }> {
  try {
    const res = await ask(RELEASES_API, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel();
      // No release to find doesn't change in a few hours; a busy GitHub, or its rate limit, may
      return res.status === 404
        ? { error: 'GitHub non trova il progetto.', retry: CHECK_EVERY_MS }
        : { error: `GitHub ha risposto con l'errore ${res.status}.`, retry: RETRY_MS };
    }
    const latest = readRelease(await res.json().catch(() => null));
    return latest ? { latest } : { error: 'GitHub ha dato una risposta che non riconosco.', retry: CHECK_EVERY_MS };
  } catch (err) {
    const cause = err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : '';
    log(`[updates] GitHub: ${err instanceof Error ? err.message : String(err)}${cause}`);
    return { error: 'GitHub non risponde: controlla la connessione a internet.', retry: RETRY_MS };
  }
}

/**
 * Asks GitHub for the latest release when a check is due: a day after the last one that got an answer, 6 hours after
 * one that didn't. The check is written down with its answer, so one cut short by a stop is done again at the next
 * start. `ask` is fetch (tests pass their own).
 */
export async function checkForUpdate(now = Date.now(), ask: Ask = fetch): Promise<void> {
  if (!config.updateCheck || checking || !due(now)) return;
  await check(now, ask);
}

/** «Controlla adesso» (#261): a check asked by hand is done at most this often, GitHub allowing 60 an hour */
export const CHECK_NOW_MS = 60_000;

/**
 * «Controlla adesso» in the header's updates panel (#261): asks GitHub now, unless a check is under way or the last
 * one is less than a minute old (that answer stands). An Italian error when the check is off; else what the page shows
 */
export async function checkNow(now = Date.now(), ask: Ask = fetch): Promise<string | undefined> {
  if (!config.updateCheck) return 'Il controllo degli aggiornamenti è spento: si riaccende nel file delle impostazioni (UPDATE_CHECK).';
  const last = Date.parse(getSetting(KEY.checkedAt) ?? '');
  if (checking || (Number.isFinite(last) && now >= last && now - last < CHECK_NOW_MS)) return undefined;
  await check(now, ask);
  return undefined;
}

/** One check: GitHub's answer written down with when to ask next, and the open pages told (the header's mark) */
async function check(now: number, ask: Ask): Promise<void> {
  checking = true;
  try {
    const answer = await askGitHub(ask);
    const error = 'error' in answer ? answer.error : '';
    if ('latest' in answer) {
      const { latest } = answer;
      setSetting(KEY.latest, JSON.stringify(latest));
      const since = readJson<{ current: string; at: string }>(KEY.since);
      // Since when this copy is behind: kept while it stays the same version, started again by an update
      if (!isNewer(latest.version, VERSION)) setSetting(KEY.since, '');
      else if (since?.current !== VERSION) setSetting(KEY.since, JSON.stringify({ current: VERSION, at: new Date(now).toISOString() }));
    }
    if (error !== (getSetting(KEY.error) ?? '')) log(`[updates] ${error || 'GitHub answers again'}`);
    setSetting(KEY.error, error);
    setSetting(KEY.checkedAt, new Date(now).toISOString());
    setSetting(KEY.next, new Date(now + ('retry' in answer ? answer.retry : CHECK_EVERY_MS)).toISOString());
  } finally {
    checking = false;
  }
  broadcast('status', {});
}

/**
 * How this kind of install is updated: a command in its folder, a new download (the one-file server, and the first
 * desktop app, whose shell couldn't update it), the app itself, or the guide
 */
const HOW: Record<typeof PACKAGE, UpdateStatus['how']> = {
  docker: 'script', image: 'guide', bundle: 'download', desktop: SELF_UPDATE ? 'app' : 'download', source: 'guide',
};

/** What Stato shows */
export function updateStatus(): UpdateStatus {
  const latest = readJson<Latest>(KEY.latest);
  const how = HOW[PACKAGE];
  return {
    enabled: config.updateCheck,
    latest: latest ? { ...latest, url: notesUrl(latest.version) } : null,
    newer: latest !== null && isNewer(latest.version, VERSION),
    devBuild: parseVersion(VERSION) === null,
    checkedAt: getSetting(KEY.checkedAt) || null,
    error: getSetting(KEY.error) || null,
    how,
    howUrl: how === 'download' || how === 'app' ? RELEASES_URL : UPDATE_GUIDE_URL,
    install: install?.state ?? null,
  };
}

/** How to update this copy, for a message */
export function howText(how: UpdateStatus['how']): string {
  if (how === 'script') return 'Per aggiornare, dal terminale nella cartella di Job Radar: ./scripts/update.sh';
  if (how === 'download') return `La nuova versione si scarica da ${RELEASES_URL}`;
  if (how === 'app') return 'Per aggiornare basta un clic: «Nuova versione», in alto o nell\'icona di stato accanto alla campanella, poi «Aggiorna ora».';
  return `Come aggiornare: ${UPDATE_GUIDE_URL}`;
}

/** A newer version out for more than a month and not installed (Stato only: Telegram already tells it every week) */
export function updateProblem(now = Date.now()): Problem | undefined {
  const status = updateStatus();
  const since = readJson<{ current: string; at: string }>(KEY.since);
  if (!status.enabled || !status.newer || since?.current !== VERSION || !(now - Date.parse(since.at) >= BEHIND_MS)) return undefined;
  return {
    key: 'update',
    text: `Job Radar non è aggiornato da più di un mese: c'è la versione ${status.latest!.version}, quella installata è la ${VERSION}.`,
    action: { label: 'Come aggiornare', section: 'aggiornamenti' },
    telegram: false,
  };
}

/**
 * A newer version is told in the technical warnings chat (`chatId`, when one is set): whoever installed Job Radar is the
 * one who updates it. Releases come often, so once a week rather than for each: on Monday, or the first day the computer
 * is on, from 9.
 */
export async function tellUpdate(chatId: string | undefined, now = new Date()): Promise<void> {
  const monday = mondayOf(localDay(now));
  if (!chatId || localHour(now) < 9 || getSetting(KEY.told) === monday) return;
  const status = updateStatus();
  if (!status.enabled || !status.newer) return;
  const { version, url } = status.latest!;
  try {
    await sendTelegram(
      `🆕 <b>È disponibile Job Radar ${esc(version)}</b> (quella installata è la ${esc(VERSION)}).\nCosa cambia: ${esc(url)}\n`
        + esc(howText(status.how)),
      undefined, chatId,
    );
    setSetting(KEY.told, monday);
  } catch (err) {
    log('[updates] telling:', err instanceof Error ? err.message : err);
  }
}

/**
 * The weekly summary's line when there is no technical warnings chat: often one person installed Job Radar for
 * themselves, and the summary is the only message they read. In a household, it says who updates it.
 */
export function weeklyUpdateLine(): string | undefined {
  const status = updateStatus();
  if (!status.enabled || !status.newer) return undefined;
  return `🆕 È disponibile Job Radar ${esc(status.latest!.version)}: la pagina Stato dice a chi gestisce Job Radar come aggiornarlo.`;
}

// ---- «Aggiorna ora» in the desktop app (#113) -------------------------------------------------------------------
// The server asks its shell (apps/desktop, main.rs) with a line on its output, which the shell keeps out of the log; the
// shell tells how it goes with lines on the server's input («update downloading 40»). The page hears each change as
// the `update` event. Installing stops the server: the app starts again with the new version.

/** The line that asks the shell to update the app */
export const UPDATE_ASK = '@job-radar-shell update\n';
/** Without news from the shell for this long, an update under way is taken as lost: «Aggiorna ora» asks again */
const LOST_MS = 10 * 60_000;

let install: { state: UpdateInstall; at: number } | null = null;

function setInstall(state: UpdateInstall, now = Date.now()): void {
  install = { state, at: now };
  broadcast('update', state);
}

/** An update is under way (asked, downloading, installing) and the shell was heard from lately */
function underWay(now: number): boolean {
  return install !== null && ['checking', 'downloading', 'installing'].includes(install.state.state) && now - install.at < LOST_MS;
}

/** Where the ask goes: the server's output, which the shell reads (tests put their own) */
export const shell = {
  ask: (line: string): void => {
    process.stdout.write(line);
  },
};

/** «Aggiorna ora»: asks the shell, unless an update is under way. An Italian error when this copy can't update itself */
export function startInstall(now = Date.now()): string | undefined {
  if (!SELF_UPDATE) return 'Questa copia di Job Radar non si aggiorna da sola: la sezione «Aggiornamenti» dice come aggiornarla.';
  if (underWay(now)) return undefined;
  setInstall({ state: 'checking', percent: null, error: null }, now);
  log('[updates] the desktop app is asked to update');
  shell.ask(UPDATE_ASK);
  return undefined;
}

/** A line from the shell: «update checking», «update downloading 40», «update installing», «update none», «update failed <why>» */
export function shellSaid(line: string, now = Date.now()): void {
  const [word, state, ...rest] = line.trim().split(/\s+/);
  if (word !== 'update') return;
  const plain = { percent: null, error: null };
  switch (state) {
    case 'checking':
    case 'none':
      setInstall({ state, ...plain }, now);
      break;
    case 'installing':
      log('[updates] installing the new version: the desktop app starts again');
      setInstall({ state, ...plain }, now);
      break;
    case 'downloading': {
      const percent = Number(rest[0]);
      setInstall({ state, percent: Number.isFinite(percent) ? Math.min(100, Math.max(0, Math.round(percent))) : null, error: null }, now);
      break;
    }
    case 'failed': {
      const why = rest.join(' ').slice(0, 300);
      log(`[updates] the desktop app couldn't update: ${why}`);
      setInstall({ state, percent: null, error: why || null }, now);
      break;
    }
  }
}

/** The shell's lines on the server's input (index.ts): each goes to every reader (the updates here, the desktop app's
 * settings in desktop.ts), which keeps the lines it knows */
export function listenToShell(input: NodeJS.ReadableStream, readers: ((line: string) => void)[] = [shellSaid]): void {
  createInterface({ input, crlfDelay: Infinity }).on('line', (line) => {
    for (const read of readers) read(line);
  });
}

/** The check, a few minutes after the start, then each hour (it asks only when due) */
export function startUpdateChecks(): void {
  if (!config.updateCheck) return;
  const tick = () => void checkForUpdate().catch((err) => log('[updates]', err instanceof Error ? err.message : err));
  setTimeout(tick, 3 * 60_000);
  setInterval(tick, HOUR);
}
