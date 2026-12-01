import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { config } from './config.ts';
import { DEFAULT_COMMUTE, parseHHMM } from '../../../shared/rules.ts';
import type { Commute, Shift, WeekdayPeriod } from '../../../shared/types.ts';
import type { Profile, Track } from './types.ts';
import { logError } from './log.ts';

const run = promisify(execFile);
const cvCache = new Map<string, string>();
// Files already reported as broken (by name and modification): logged once, not on every read
const reported = new Set<string>();

export function listProfiles(): Profile[] {
  const profiles: Profile[] = [];
  for (const f of readdirSync(config.profilesDir).filter((f) => f.endsWith('.json'))) {
    const path = resolve(config.profilesDir, f);
    try {
      const raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
      const id = (raw as { id?: unknown })?.id;
      const checked = validateProfile(raw, typeof id === 'string' ? id : '');
      if (typeof checked === 'string') throw new Error(checked);
      profiles.push(checked);
    } catch (err) {
      const key = `${f}:${safeMtime(path)}`;
      if (!reported.has(key)) {
        reported.add(key);
        logError(`[profiles] skipping ${f}: ${err instanceof Error ? err.message : err}`);
      }
    }
  }
  return profiles.sort((a, b) => a.name.localeCompare(b.name));
}

function safeMtime(path: string): string {
  try {
    return String(statSync(path).mtimeMs);
  } catch {
    return '?';
  }
}

export function getProfile(id: string): Profile | undefined {
  return listProfiles().find((p) => p.id === id);
}

/** Write the profile file atomically (temp file + rename: never a half-written profile) */
export function saveProfile(profile: Profile): void {
  if (!/^[a-z0-9-]+$/.test(profile.id)) throw new Error('invalid profile id');
  const path = resolve(config.profilesDir, `${profile.id}.json`);
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(profile, null, 2)}\n`);
  renameSync(tmp, path);
  cvCache.delete(profile.id);
}

// ---- validation --------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

class Invalid extends Error {}

function str(v: unknown, field: string, max: number, opts: { empty?: boolean } = {}): string {
  if (typeof v !== 'string') throw new Invalid(`${field}: deve essere un testo`);
  const s = v.trim();
  if (!s && !opts.empty) throw new Invalid(`${field}: non può essere vuoto`);
  if (s.length > max) throw new Invalid(`${field}: troppo lungo (max ${max} caratteri)`);
  return s;
}

function strList(v: unknown, field: string, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) throw new Invalid(`${field}: deve essere un elenco`);
  const list = v.map((x, i) => str(x, `${field}[${i + 1}]`, maxLen, { empty: true })).filter(Boolean);
  if (list.length > maxItems) throw new Invalid(`${field}: troppi elementi (max ${maxItems})`);
  return list;
}

function int(v: unknown, field: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw new Invalid(`${field}: deve essere un numero intero da ${min} a ${max}`);
  }
  return v;
}

function bool(v: unknown, field: string): boolean {
  if (typeof v !== 'boolean') throw new Invalid(`${field}: deve essere vero o falso`);
  return v;
}

function num(v: unknown, field: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw new Invalid(`${field}: deve essere un numero da ${min} a ${max}`);
  }
  return v;
}

/** Home address with its coordinates when known; undefined when no address is set */
function home(v: unknown): Profile['home'] {
  if (v === undefined) return undefined;
  if (!isObj(v)) throw new Invalid('home: formato non valido');
  const address = str(v.address, 'home.address', 200, { empty: true });
  if (!address) return undefined;
  if ((v.lat === undefined) !== (v.lon === undefined)) throw new Invalid('home: servono sia lat che lon');
  return {
    address,
    ...(v.lat !== undefined && { lat: num(v.lat, 'home.lat', -90, 90), lon: num(v.lon, 'home.lon', -180, 180) }),
  };
}

const PERIODS: readonly WeekdayPeriod[] = ['weekday-school', 'weekday-holiday'];

function shift(v: unknown, field: string, fallback: Shift): Shift {
  if (v === undefined) return fallback;
  if (!isObj(v)) throw new Invalid(`${field}: formato non valido`);
  const start = parseHHMM(typeof v.start === 'string' ? v.start : undefined);
  const end = parseHHMM(typeof v.end === 'string' ? v.end : undefined);
  if (start === undefined || end === undefined) throw new Invalid(`${field}: orari nel formato HH:MM`);
  if (end <= start) throw new Invalid(`${field}: l'uscita deve essere dopo l'entrata`);
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return { start: hhmm(start), end: hhmm(end) };
}

/** Usual hours for the bus itineraries; undefined when not set (defaults apply) */
function commute(v: unknown): Commute | undefined {
  if (v === undefined) return undefined;
  if (!isObj(v)) throw new Invalid('commute: formato non valido');
  // Older profiles had one usual day, possibly saturday or sunday: weekdays are now always Monday-Friday
  const day = PERIODS.includes(v.day as WeekdayPeriod) ? (v.day as WeekdayPeriod) : DEFAULT_COMMUTE.day;
  const fullTime = shift(v.fullTime, 'commute.fullTime', DEFAULT_COMMUTE.fullTime);
  const partTime = shift(v.partTime, 'commute.partTime', DEFAULT_COMMUTE.partTime);
  // No weekend hours yet: the same as on weekdays
  const weekend = v.weekend === undefined ? {} : v.weekend;
  if (!isObj(weekend)) throw new Invalid('commute.weekend: formato non valido');
  return {
    day,
    fullTime,
    partTime,
    weekend: {
      fullTime: shift(weekend.fullTime, 'commute.weekend.fullTime', fullTime),
      partTime: shift(weekend.partTime, 'commute.weekend.partTime', partTime),
    },
  };
}

function track(v: unknown, i: number): Track {
  const f = `tracks[${i + 1}]`;
  if (!isObj(v)) throw new Invalid(`${f}: formato non valido`);
  const id = str(v.id, `${f}.id`, 40);
  if (!/^[a-z0-9-]+$/.test(id)) throw new Invalid(`${f}.id: solo lettere minuscole, numeri e trattini`);
  return {
    id,
    label: str(v.label, `${f}.label`, 120),
    priority: int(v.priority, `${f}.priority`, 1, 10),
    queries: strList(v.queries, `${f}.queries`, 30, 100),
  };
}

function cvFile(v: unknown, i: number): string {
  const file = str(v, `cvFiles[${i + 1}]`, 300);
  if (isAbsolute(file) || file.split(/[\\/]/).includes('..')) {
    throw new Invalid(`cvFiles[${i + 1}]: percorso relativo alla cartella private/`);
  }
  return file;
}

/**
 * Check a profile (from the UI or a file) and return it cleaned up (trimmed strings,
 * known fields only), or an Italian error message.
 */
export function validateProfile(body: unknown, id: string): Profile | string {
  try {
    if (!isObj(body)) throw new Invalid('profilo: formato non valido');
    if (!/^[a-z0-9-]+$/.test(id)) throw new Invalid('id del profilo non valido');
    const loc = body.location;
    if (!isObj(loc)) throw new Invalid('location: formato non valido');
    const exclude = body.exclude;
    if (!isObj(exclude)) throw new Invalid('exclude: formato non valido');
    const notify = body.notify;
    if (!isObj(notify)) throw new Invalid('notify: formato non valido');
    if (!Array.isArray(body.tracks) || body.tracks.length === 0 || body.tracks.length > 10) {
      throw new Invalid('tracks: da 1 a 10 tipi di lavoro');
    }
    const tracks = body.tracks.map(track);
    if (new Set(tracks.map((t) => t.id)).size !== tracks.length) throw new Invalid('tracks: id ripetuti');
    if (!Array.isArray(body.cvFiles)) throw new Invalid('cvFiles: deve essere un elenco');
    if (body.cvFiles.length > 10) throw new Invalid('cvFiles: troppi elementi (max 10)');

    const profile: Profile = {
      id,
      name: str(body.name, 'name', 80),
      location: {
        label: str(loc.label, 'location.label', 200, { empty: true }),
        searchWhere: str(loc.searchWhere, 'location.searchWhere', 100),
        radiusKm: int(loc.radiusKm, 'location.radiusKm', 1, 100),
        allowedPlaces: strList(loc.allowedPlaces, 'location.allowedPlaces', 200, 100),
        ...(loc.blockedPlaces !== undefined && {
          blockedPlaces: strList(loc.blockedPlaces, 'location.blockedPlaces', 200, 100),
        }),
        ...(loc.vaguePlaces !== undefined && {
          vaguePlaces: strList(loc.vaguePlaces, 'location.vaguePlaces', 50, 100),
        }),
        allowRemote: bool(loc.allowRemote, 'location.allowRemote'),
      },
      tracks,
      hours: strList(body.hours, 'hours', 10, 40),
      shiftsOk: bool(body.shiftsOk, 'shiftsOk'),
      exclude: { keywords: strList(exclude.keywords, 'exclude.keywords', 200, 100) },
      languages: str(body.languages, 'languages', 300, { empty: true }),
      notes: str(body.notes, 'notes', 4000, { empty: true }),
      cvFiles: body.cvFiles.map(cvFile),
      notify: {
        telegram: bool(notify.telegram, 'notify.telegram'),
        minScore: int(notify.minScore, 'notify.minScore', 0, 100),
      },
    };
    const h = home(body.home);
    if (h) profile.home = h;
    const c = commute(body.commute);
    if (c) profile.commute = c;
    return profile;
  } catch (err) {
    if (err instanceof Invalid) return `Profilo non valido: ${err.message}`;
    throw err;
  }
}

// ---- CV text -------------------------------------------------------------------

/** Plain text of the profile's CVs (pdftotext from poppler-utils), cached per profile */
export async function cvText(profile: Profile): Promise<string> {
  const cached = cvCache.get(profile.id);
  if (cached !== undefined) return cached;

  const parts: string[] = [];
  for (const file of profile.cvFiles) {
    const path = resolve(config.privateDir, file);
    const rel = relative(config.privateDir, path);
    if (!rel || rel.startsWith('..') || isAbsolute(rel) || !existsSync(path)) continue;
    if (path.endsWith('.pdf')) {
      const { stdout } = await run('pdftotext', ['-layout', path, '-'], { timeout: 20_000 });
      parts.push(stdout);
    } else {
      parts.push(readFileSync(path, 'utf8'));
    }
  }
  const text = parts
    .join('\n\n')
    .split('\n')
    .map((l) => l.replace(/\s{2,}/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  cvCache.set(profile.id, text);
  return text;
}
