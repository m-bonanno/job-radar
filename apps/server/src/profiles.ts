import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { config } from './config.ts';
import { CV_MAX_BYTES, DEFAULT_COMMUTE, maxBirthYear, parseHHMM, PROFILE_LIMITS as LIMITS } from '../../../shared/rules.ts';
import type { Commute, HomePrecision, RemoteArea, Shift, Travel, TravelMode, WeekdayPeriod } from '../../../shared/types.ts';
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

// ---- new profiles and CVs ------------------------------------------------------

/** "Maria Rossi" -> "maria-rossi" (plus a number when taken) */
function newId(name: string): string {
  const base = name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'profilo';
  const taken = new Set(listProfiles().map((p) => p.id));
  let id = base;
  for (let n = 2; taken.has(id) || existsSync(resolve(config.profilesDir, `${id}.json`)); n++) id = `${base}-${n}`;
  return id;
}

/**
 * A new profile with sensible defaults, from the few things asked when creating it;
 * the rest is edited in the Profile tab. Returns the profile or an Italian error message.
 */
export function createProfile(body: unknown): Profile | string {
  if (!isObj(body)) return 'Dati non validi';
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const town = typeof body.town === 'string' ? body.town.trim() : '';
  const queries = Array.isArray(body.queries)
    ? body.queries.filter((q): q is string => typeof q === 'string').map((q) => q.trim()).filter(Boolean)
    : [];
  if (!name || name.length > LIMITS.name) return `Scrivi un nome (massimo ${LIMITS.name} caratteri)`;
  if (!town || town.length > LIMITS.town) return `Scrivi la città o il paese dove cercare (massimo ${LIMITS.town} caratteri)`;
  if (!queries.length) return 'Scrivi almeno un lavoro da cercare';
  const draft = {
    id: newId(name),
    name,
    location: { label: town, searchWhere: town, radiusKm: 15, allowedPlaces: [town], allowRemote: false },
    tracks: [{ id: 'main', label: 'Lavori cercati', priority: 1, queries: queries.slice(0, LIMITS.queries.items) }],
    hours: ['full-time', 'part-time'],
    shiftsOk: false,
    exclude: { keywords: ['porta a porta', 'provvigion*', 'partita iva'] },
    languages: '',
    notes: '',
    cvFiles: [],
    notify: { telegram: false, minScore: 75, followUpDays: 7, brief: true },
  };
  const profile = validateProfile(draft, draft.id);
  if (typeof profile === 'string') return profile;
  saveProfile(profile);
  return profile;
}

/** CVs uploaded from the UI go to private/cv/<profile id>/ */
const cvDir = (profileId: string) => resolve(config.privateDir, 'cv', profileId);

/** Characters of text read from one CV (0: a scanned PDF without text, which the AI can't read) */
export async function cvChars(file: string): Promise<number> {
  const path = resolve(config.privateDir, file);
  const { stdout } = await run('pdftotext', ['-layout', path, '-'], { timeout: 20_000 });
  return stdout.replace(/\s+/g, ' ').trim().length;
}

/** Store an uploaded PDF CV and add it to the profile. Returns the profile or an Italian error message. */
export function addCv(profile: Profile, body: unknown): Profile | string {
  if (!isObj(body) || typeof body.fileName !== 'string' || typeof body.data !== 'string') return 'File non valido';
  if (profile.cvFiles.length >= LIMITS.cvFiles) return `Al massimo ${LIMITS.cvFiles} CV per profilo`;
  const pdf = Buffer.from(body.data, 'base64');
  if (pdf.length > CV_MAX_BYTES) return `Il file supera ${LIMITS.cvMb} MB`;
  if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') return 'Serve un file PDF';
  // Only the last path part, plain characters, always .pdf
  const stem = basename(body.fileName).replace(/\.pdf$/i, '').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim().slice(0, 80) || 'CV';
  mkdirSync(cvDir(profile.id), { recursive: true });
  let name = `${stem}.pdf`;
  for (let n = 2; existsSync(resolve(cvDir(profile.id), name)); n++) name = `${stem} (${n}).pdf`;
  writeFileSync(resolve(cvDir(profile.id), name), pdf);
  const updated = { ...profile, cvFiles: [...profile.cvFiles, `cv/${profile.id}/${name}`] };
  saveProfile(updated);
  return updated;
}

/** Take a CV off the profile; the file is deleted only when it was uploaded from the UI */
export function removeCv(profile: Profile, file: unknown): Profile | string {
  if (typeof file !== 'string' || !profile.cvFiles.includes(file)) return 'CV non trovato';
  const path = resolve(config.privateDir, file);
  if (dirname(path) === cvDir(profile.id) && existsSync(path)) unlinkSync(path);
  const updated = { ...profile, cvFiles: profile.cvFiles.filter((f) => f !== file) };
  saveProfile(updated);
  return updated;
}

// ---- deleted profiles ------------------------------------------------------------
// A deleted profile's file and the CVs uploaded for it wait 30 days in private/.deleted/<id>-<time>/, laid
// out as in private/ (profiles/<id>.json, cv/<id>/), to be put back by hand if it was deleted by mistake;
// then they are deleted. Its matches leave the database at once (db.ts deleteProfileData, backups.ts).

const DELETED_DIR = resolve(config.privateDir, '.deleted');
export const KEEP_DELETED_DAYS = 30;

/** "2026-12-02T13-45-00-000Z": a time that can be part of a folder name */
const stamp = (d: Date) => d.toISOString().replace(/[:.]/g, '-');

/** When a folder in private/.deleted was made, from its name (null: not one of ours) */
function deletedAt(name: string): number | null {
  const m = /-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/.exec(name);
  return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`) : null;
}

/** Rename, or copy and remove when the two places are on different disks */
function move(from: string, to: string): void {
  try {
    renameSync(from, to);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
    cpSync(from, to, { recursive: true });
    rmSync(from, { recursive: true, force: true });
  }
}

/**
 * Delete a profile: its file and the CVs uploaded for it move to private/.deleted (files it points to
 * elsewhere in private/ stay where they are). Returns the folder they went to.
 */
export function deleteProfile(profile: Profile, now = new Date()): string {
  const dest = resolve(DELETED_DIR, `${profile.id}-${stamp(now)}`);
  mkdirSync(resolve(dest, 'profiles'), { recursive: true, mode: 0o700 });
  move(resolve(config.profilesDir, `${profile.id}.json`), resolve(dest, 'profiles', `${profile.id}.json`));
  if (existsSync(cvDir(profile.id))) {
    mkdirSync(resolve(dest, 'cv'), { recursive: true, mode: 0o700 });
    move(cvDir(profile.id), resolve(dest, 'cv', profile.id));
  }
  cvCache.delete(profile.id);
  return dest;
}

/** Profiles deleted more than 30 days ago are gone for good (daily maintenance); returns how many */
export function purgeDeletedProfiles(now = Date.now()): number {
  let purged = 0;
  let names: string[] = [];
  try {
    names = readdirSync(DELETED_DIR);
  } catch {
    return 0;
  }
  for (const name of names) {
    const path = resolve(DELETED_DIR, name);
    const at = deletedAt(name) ?? statSync(path).mtimeMs;
    if (now - at < KEEP_DELETED_DAYS * 86_400_000) continue;
    rmSync(path, { recursive: true, force: true });
    purged++;
  }
  return purged;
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

function strList(v: unknown, field: string, limit: { items: number; length: number }): string[] {
  if (!Array.isArray(v)) throw new Invalid(`${field}: deve essere un elenco`);
  const list = v.map((x, i) => str(x, `${field}[${i + 1}]`, limit.length, { empty: true })).filter(Boolean);
  if (list.length > limit.items) throw new Invalid(`${field}: troppi elementi (max ${limit.items})`);
  return list;
}

function int(v: unknown, field: string, { min, max }: { min: number; max: number }): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw new Invalid(`${field}: deve essere un numero intero da ${min} a ${max}`);
  }
  return v;
}

function bool(v: unknown, field: string): boolean {
  if (typeof v !== 'boolean') throw new Invalid(`${field}: deve essere vero o falso`);
  return v;
}

function num(v: unknown, field: string, { min, max }: { min: number; max: number }): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw new Invalid(`${field}: deve essere un numero da ${min} a ${max}`);
  }
  return v;
}

// What a coordinate is, not a choice (and never typed in a form): not in PROFILE_LIMITS
const LATITUDE = { min: -90, max: 90 };
const LONGITUDE = { min: -180, max: 180 };

/** Home address with its coordinates when known; undefined when no address is set */
function home(v: unknown): Profile['home'] {
  if (v === undefined) return undefined;
  if (!isObj(v)) throw new Invalid('home: formato non valido');
  const address = str(v.address, 'home.address', LIMITS.homeAddress, { empty: true });
  if (!address) return undefined;
  if ((v.lat === undefined) !== (v.lon === undefined)) throw new Invalid('home: servono sia lat che lon');
  return {
    address,
    ...(v.lat !== undefined && { lat: num(v.lat, 'home.lat', LATITUDE), lon: num(v.lon, 'home.lon', LONGITUDE) }),
    ...(typeof v.found === 'string' && v.found.trim() && { found: v.found.trim().slice(0, LIMITS.homeFound) }),
    ...(HOME_PRECISIONS.includes(v.precision as HomePrecision) && { precision: v.precision as HomePrecision }),
    ...(v.pinned === true && { pinned: true }),
  };
}

const HOME_PRECISIONS: readonly HomePrecision[] = ['house', 'street', 'area'];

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

const MODES: readonly TravelMode[] = ['car', 'bus', 'train', 'bike'];

/** How the candidate gets to work; undefined when not answered yet */
function travel(v: unknown): Travel | undefined {
  if (v === undefined) return undefined;
  if (!isObj(v) || !Array.isArray(v.modes)) throw new Invalid('travel: formato non valido');
  const modes = [...new Set(v.modes)].filter((m): m is TravelMode => MODES.includes(m as TravelMode));
  return { modes, ...(v.remoteOnly === true && { remoteOnly: true }) };
}

function track(v: unknown, i: number): Track {
  const f = `tracks[${i + 1}]`;
  if (!isObj(v)) throw new Invalid(`${f}: formato non valido`);
  const id = str(v.id, `${f}.id`, LIMITS.trackId);
  if (!/^[a-z0-9-]+$/.test(id)) throw new Invalid(`${f}.id: solo lettere minuscole, numeri e trattini`);
  return {
    id,
    label: str(v.label, `${f}.label`, LIMITS.trackLabel),
    priority: int(v.priority, `${f}.priority`, LIMITS.priority),
    queries: strList(v.queries, `${f}.queries`, LIMITS.queries),
  };
}

function cvFile(v: unknown, i: number): string {
  const file = str(v, `cvFiles[${i + 1}]`, LIMITS.cvPath);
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
    if (!Array.isArray(body.tracks) || body.tracks.length === 0 || body.tracks.length > LIMITS.tracks) {
      throw new Invalid(`tracks: da 1 a ${LIMITS.tracks} tipi di lavoro`);
    }
    const tracks = body.tracks.map(track);
    if (new Set(tracks.map((t) => t.id)).size !== tracks.length) throw new Invalid('tracks: id ripetuti');
    if (!Array.isArray(body.cvFiles)) throw new Invalid('cvFiles: deve essere un elenco');
    if (body.cvFiles.length > LIMITS.cvFiles) throw new Invalid(`cvFiles: troppi elementi (max ${LIMITS.cvFiles})`);

    const profile: Profile = {
      id,
      name: str(body.name, 'name', LIMITS.name),
      location: {
        label: str(loc.label, 'location.label', LIMITS.areaLabel, { empty: true }),
        searchWhere: str(loc.searchWhere, 'location.searchWhere', LIMITS.town),
        radiusKm: int(loc.radiusKm, 'location.radiusKm', LIMITS.radiusKm),
        allowedPlaces: strList(loc.allowedPlaces, 'location.allowedPlaces', LIMITS.places),
        ...(loc.blockedPlaces !== undefined && {
          blockedPlaces: strList(loc.blockedPlaces, 'location.blockedPlaces', LIMITS.places),
        }),
        ...(loc.vaguePlaces !== undefined && {
          vaguePlaces: strList(loc.vaguePlaces, 'location.vaguePlaces', LIMITS.vaguePlaces),
        }),
        allowRemote: bool(loc.allowRemote, 'location.allowRemote'),
        ...(['it', 'eu', 'americas', 'world'].includes(loc.remoteArea as string) && { remoteArea: loc.remoteArea as RemoteArea }),
      },
      tracks,
      hours: strList(body.hours, 'hours', LIMITS.hours),
      shiftsOk: bool(body.shiftsOk, 'shiftsOk'),
      exclude: { keywords: strList(exclude.keywords, 'exclude.keywords', LIMITS.excludeWords) },
      languages: str(body.languages, 'languages', LIMITS.languages, { empty: true }),
      notes: str(body.notes, 'notes', LIMITS.notes, { empty: true }),
      ...(body.birthYear != null && body.birthYear !== '' && {
        birthYear: int(body.birthYear, 'birthYear', { min: LIMITS.birthYear.min, max: maxBirthYear() }),
      }),
      ...(body.naspi === true && { naspi: true }),
      cvFiles: body.cvFiles.map(cvFile),
      notify: {
        telegram: bool(notify.telegram, 'notify.telegram'),
        minScore: int(notify.minScore, 'notify.minScore', LIMITS.minScore),
        ...(notify.brief === true && { brief: true }),
        ...(notify.digestHour != null && { digestHour: int(notify.digestHour, 'notify.digestHour', LIMITS.digestHour) }),
        ...(notify.followUpDays != null && { followUpDays: int(notify.followUpDays, 'notify.followUpDays', LIMITS.followUpDays) }),
        ...(typeof notify.chatId === 'string' && notify.chatId.trim() !== '' && { chatId: chatId(notify.chatId) }),
      },
    };
    const h = home(body.home);
    if (h) profile.home = h;
    const c = commute(body.commute);
    if (c) profile.commute = c;
    const t = travel(body.travel);
    if (t) profile.travel = t;
    if (body.relearnEvery != null) profile.relearnEvery = int(body.relearnEvery, 'relearnEvery', LIMITS.relearnEvery);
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

/** A Telegram channel: its numeric id ("-100…") or its public @name */
function chatId(v: string): string {
  const id = v.trim();
  if (!/^-?\d{5,20}$/.test(id) && !/^@[A-Za-z0-9_]{5,32}$/.test(id)) {
    throw new Invalid('notify.chatId: un numero (es. -1001234567890) oppure @nomecanale');
  }
  return id;
}
