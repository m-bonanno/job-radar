import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { config } from './config.ts';
import { cvDocOf, cvTextOf, db, dropCvTexts, forgetProfileRows, profileRow, profileRows, saveCvText, writeProfileRow, type ProfileRow } from './db.ts';
import { cvDocText } from '../../../shared/cv.ts';
import { REQUIREMENT_IDS, type Requirement } from '../../../shared/requirements.ts';
import { CV_MAX_BYTES, DEFAULT_COMMUTE, maxBirthYear, parseHHMM, POSTING_LANGUAGES, PROFILE_LIMITS as LIMITS } from '../../../shared/rules.ts';
import type { Commute, CvPicture, HomePrecision, PostingLanguage, RemoteArea, Shift, Travel, TravelMode, WeekdayPeriod } from '../../../shared/types.ts';
import { broadcast } from './events.ts';
import { placeAlone } from './filters.ts';
import type { Profile, Track } from './types.ts';
import { logError } from './log.ts';
import { PDF_UNREADABLE, pdfPictures, pdfText } from './pdf.ts';
import { escapeRegex, normalize } from './text.ts';

// Profiles already reported as broken (by id and last change): logged once, not on every read
const reported = new Set<string>();

/** What a profile id may be: a random one (newProfileId), or one made from a name by older releases */
export const PROFILE_ID = /^[a-z0-9-]+$/;

/** A profile's stored JSON, checked again on the way out (a broken one is skipped and logged once) */
function parseRow(row: ProfileRow): Profile | undefined {
  try {
    const checked = validateProfile(JSON.parse(row.data) as unknown, row.id);
    if (typeof checked === 'string') throw new Error(checked);
    return checked;
  } catch (err) {
    const key = `${row.id}:${row.updated_at}`;
    if (!reported.has(key)) {
      reported.add(key);
      logError(`[profiles] skipping profile ${row.id}: ${err instanceof Error ? err.message : err}`);
    }
    return undefined;
  }
}

export function listProfiles(): Profile[] {
  return profileRows().map(parseRow).filter((p): p is Profile => p !== undefined).sort((a, b) => a.name.localeCompare(b.name));
}

export function getProfile(id: string): Profile | undefined {
  const row = profileRow(id);
  return row && parseRow(row);
}

/** Write the profile and tell the open pages, which send it whole; the text kept for CVs it no longer lists goes */
export function saveProfile(profile: Profile): void {
  if (!PROFILE_ID.test(profile.id)) throw new Error('invalid profile id');
  writeProfileRow(profile.id, JSON.stringify(profile));
  dropCvTexts(profile.id, profile.cvFiles);
  broadcast('profile', { profileId: profile.id });
}

// ---- new profiles and CVs ------------------------------------------------------

/** A random id: it says nothing about the person (it shows in addresses, logs, folder and file names) */
export function newProfileId(): string {
  let id: string;
  do id = randomBytes(6).toString('hex');
  while (profileRow(id));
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
    id: newProfileId(),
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

const MAX_CV_PICTURES = 3;

/** CVs uploaded from the UI go to private/cv/<profile id>/ */
const cvDir = (profileId: string) => resolve(config.privateDir, 'cv', profileId);

/** Where a CV is; nothing for a missing file or a path outside private/ */
function cvPath(file: string): string | undefined {
  const path = resolve(config.privateDir, file);
  const rel = relative(config.privateDir, path);
  return !rel || rel.startsWith('..') || isAbsolute(rel) || !existsSync(path) ? undefined : path;
}

/** A CV's text, read from its file (pdf.ts for a PDF); nothing for a missing file or a path outside private/ */
export async function cvTextFromFile(file: string): Promise<string | undefined> {
  const path = cvPath(file);
  if (!path) return undefined;
  return path.endsWith('.pdf') ? pdfText(readFileSync(path)) : readFileSync(path, 'utf8');
}

/**
 * Read a CV's text and keep it in the database, so it is read once. A PDF that can't be read (damaged, locked by a
 * password, too slow or too big to read) is kept as no text: not read again for every posting; uploaded again, it is
 * read again. A failure of the reader itself throws, and the CV is read again next time.
 */
async function readCvFile(profileId: string, file: string): Promise<string | undefined> {
  let text: string | undefined;
  try {
    text = await cvTextFromFile(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== PDF_UNREADABLE) throw err;
    logError(`[profiles] a CV couldn't be read: ${(err as Error).message}`);
    text = '';
  }
  if (text !== undefined) saveCvText(profileId, file, text);
  return text;
}

/** Characters of text read from one CV, now kept (0: a scanned PDF without text, which the AI can't read) */
export async function cvChars(profileId: string, file: string): Promise<number> {
  const text = await readCvFile(profileId, file);
  return text?.replace(/\s+/g, ' ').trim().length ?? 0;
}

/**
 * The pictures of the profile's CVs that could be the person's photo (#337), at most three, one found in two files
 * once. Only offered: nothing is kept. A CV that can't be read gives none, nor does one in another profile's folder (a
 * list saved before the upload was the only way in could name it).
 */
export async function cvPictures(profile: Profile): Promise<CvPicture[]> {
  const found = new Map<string, CvPicture>();
  for (const file of profile.cvFiles) {
    if (found.size >= MAX_CV_PICTURES) break;
    const path = cvPath(file);
    if (!path?.endsWith('.pdf')) continue;
    const [area, folder, inside] = relative(config.privateDir, path).split(sep);
    if (area === 'cv' && inside !== undefined && folder !== profile.id) continue;
    try {
      for (const { width, height, rgba } of await pdfPictures(readFileSync(path))) {
        const picture = { width, height, rgba: Buffer.from(rgba).toString('base64') };
        found.set(picture.rgba, picture);
      }
    } catch (err) {
      logError(`[profiles] a CV's pictures couldn't be read: ${(err as Error).message}`);
    }
  }
  return [...found.values()].slice(0, MAX_CV_PICTURES);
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

// ---- deleted and imported profiles -------------------------------------------------
// A deleted profile's JSON and the CVs uploaded for it wait 30 days in private/.deleted/<id>-<time>/, laid out as
// private/ was (profiles/<id>.json, cv/<id>/): put back in private/profiles/ and private/cv/, they come in again at
// the next start (profileImport.ts), under a new id. The files the import took in wait 30 days in
// private/.imported/profiles-<time>/. Then both are deleted. Its matches leave the database at once (db.ts
// deleteProfileData, backups.ts).

const DELETED_DIR = resolve(config.privateDir, '.deleted');
export const IMPORTED_DIR = resolve(config.privateDir, '.imported');
export const KEEP_DELETED_DAYS = 30;

/** "2026-12-02T13-45-00-000Z": a time that can be part of a folder name */
export const stamp = (d: Date) => d.toISOString().replace(/[:.]/g, '-');

/** When a folder in private/.deleted or .imported was made, from its name (null: not one of ours) */
function deletedAt(name: string): number | null {
  const m = /-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/.exec(name);
  return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`) : null;
}

/** Rename, or copy and remove when the two places are on different disks */
export function move(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
  try {
    renameSync(from, to);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
    cpSync(from, to, { recursive: true });
    rmSync(from, { recursive: true, force: true });
  }
}

/**
 * Delete a profile: its JSON goes from the database to private/.deleted with the CVs uploaded for it (files it
 * points to elsewhere in private/ stay where they are). Returns the folder they went to.
 */
export function deleteProfile(profile: Profile, now = new Date()): string {
  const dest = resolve(DELETED_DIR, `${profile.id}-${stamp(now)}`);
  mkdirSync(resolve(dest, 'profiles'), { recursive: true, mode: 0o700 });
  writeFileSync(resolve(dest, 'profiles', `${profile.id}.json`), `${JSON.stringify(profile, null, 2)}\n`, { mode: 0o600 });
  if (existsSync(cvDir(profile.id))) move(cvDir(profile.id), resolve(dest, 'cv', profile.id));
  forgetProfileRows(db, profile.id);
  return dest;
}

/** Profiles deleted, and files imported, more than 30 days ago are gone for good (daily maintenance); returns how many */
export function purgeDeletedProfiles(now = Date.now()): number {
  let purged = 0;
  for (const dir of [DELETED_DIR, IMPORTED_DIR]) {
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      const path = resolve(dir, name);
      const at = deletedAt(name) ?? statSync(path).mtimeMs;
      if (now - at < KEEP_DELETED_DAYS * 86_400_000) continue;
      rmSync(path, { recursive: true, force: true });
      purged++;
    }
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

/**
 * The search town without its province, by name too («Rho, Milano», «Rho (Milano)»).
 * shortcut: of two towns with one name (Castro, San Teodoro) the map takes the better known: ask which when someone needs it
 */
const townAlone = (typed: string): string => placeAlone(typed.split(/[,(]/)[0]!.trim()) || typed;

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
  return {
    modes,
    ...(v.remoteOnly === true && { remoteOnly: true }),
    ...(v.busPass != null && v.busPass !== '' && { busPass: int(v.busPass, 'travel.busPass', LIMITS.busPass) }),
    ...(v.carCents != null && v.carCents !== '' && { carCents: int(v.carCents, 'travel.carCents', LIMITS.carCents) }),
  };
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
    if (!PROFILE_ID.test(id)) throw new Invalid('id del profilo non valido');
    const loc = body.location;
    if (!isObj(loc)) throw new Invalid('location: formato non valido');
    const exclude = body.exclude;
    if (!isObj(exclude)) throw new Invalid('exclude: formato non valido');
    const notify = body.notify;
    if (!isObj(notify)) throw new Invalid('notify: formato non valido');
    if (!Array.isArray(body.tracks) || body.tracks.length === 0 || body.tracks.length > LIMITS.tracks) {
      throw new Invalid(`tracks: da 1 a ${LIMITS.tracks} tipi di lavoro`);
    }
    const town = str(loc.searchWhere, 'location.searchWhere', LIMITS.town);
    const alone = townAlone(town);
    const zones = strList(loc.allowedPlaces, 'location.allowedPlaces', LIMITS.places).map((p) => (p === town ? alone : placeAlone(p)));
    const tracks = body.tracks.map(track);
    if (new Set(tracks.map((t) => t.id)).size !== tracks.length) throw new Invalid('tracks: id ripetuti');
    if (!Array.isArray(body.cvFiles)) throw new Invalid('cvFiles: deve essere un elenco');
    if (body.cvFiles.length > LIMITS.cvFiles) throw new Invalid(`cvFiles: troppi elementi (max ${LIMITS.cvFiles})`);

    const profile: Profile = {
      id,
      name: str(body.name, 'name', LIMITS.name),
      location: {
        label: str(loc.label, 'location.label', LIMITS.areaLabel, { empty: true }).replace(town, () => alone),
        searchWhere: alone,
        radiusKm: int(loc.radiusKm, 'location.radiusKm', LIMITS.radiusKm),
        allowedPlaces: [...new Set(zones)],
        // As typed: «Milano» alone would leave out «Rho, Milano» too, and what only names it
        ...(loc.blockedPlaces !== undefined && { blockedPlaces: strList(loc.blockedPlaces, 'location.blockedPlaces', LIMITS.places) }),
        ...(loc.vaguePlaces !== undefined && {
          vaguePlaces: strList(loc.vaguePlaces, 'location.vaguePlaces', LIMITS.vaguePlaces),
        }),
        allowRemote: bool(loc.allowRemote, 'location.allowRemote'),
        ...(['it', 'eu', 'americas', 'world'].includes(loc.remoteArea as string) && { remoteArea: loc.remoteArea as RemoteArea }),
      },
      tracks,
      hours: strList(body.hours, 'hours', LIMITS.hours),
      shiftsOk: bool(body.shiftsOk, 'shiftsOk'),
      exclude: {
        keywords: strList(exclude.keywords, 'exclude.keywords', LIMITS.excludeWords),
        // Only the languages a posting can be told apart in, in their own order; none ticked off is no rule
        ...(Array.isArray(exclude.languages) && exclude.languages.some((l) => POSTING_LANGUAGES.includes(l as PostingLanguage)) && {
          languages: POSTING_LANGUAGES.filter((l) => (exclude.languages as unknown[]).includes(l)),
        }),
        ...(exclude.titleMustHave !== undefined && {
          titleMustHave: strList(exclude.titleMustHave, 'exclude.titleMustHave', LIMITS.excludeWords),
        }),
        ...(exclude.titleWords !== undefined && {
          titleWords: strList(exclude.titleWords, 'exclude.titleWords', LIMITS.excludeWords),
        }),
      },
      languages: str(body.languages, 'languages', LIMITS.languages, { empty: true }),
      notes: str(body.notes, 'notes', LIMITS.notes, { empty: true }),
      ...(body.birthYear != null && body.birthYear !== '' && {
        birthYear: int(body.birthYear, 'birthYear', { min: LIMITS.birthYear.min, max: maxBirthYear() }),
      }),
      ...(body.naspi === true && { naspi: true }),
      ...(body.minNetMonthly != null && body.minNetMonthly !== '' && body.minNetMonthly !== 0 && {
        minNetMonthly: int(body.minNetMonthly, 'minNetMonthly', LIMITS.minNetMonthly),
      }),
      // Nothing ticked is «never said» (no `has`), not «has nothing»
      ...(Array.isArray(body.has) && body.has.some((h) => REQUIREMENT_IDS.includes(h as Requirement)) && {
        has: REQUIREMENT_IDS.filter((id) => (body.has as unknown[]).includes(id)),
      }),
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

/**
 * The search town changed in Profilo → Dove (#248), as a new profile sets it: the new town becomes an accepted zone
 * (in the old town's place when the list is full) and is no longer excluded, and the area's name the AI reads follows
 * («Rho e dintorni» becomes «Lainate e dintorni»; a name without the old town as a word, like «Zona rhodense», becomes
 * the new town). The old town and the other zones stay accepted: postings there still fit, and they are the person's
 * to remove. `after` is changed in place; nothing happens for the same town spelled another way.
 */
export function moveTown(before: Profile['location'], after: Profile['location']): void {
  const from = before.searchWhere.trim();
  const to = after.searchWhere.trim();
  if (normalize(from) === normalize(to)) return;
  const is = (place: string, town: string) => normalize(place) === normalize(town);
  if (!after.allowedPlaces.some((p) => is(p, to))) {
    if (after.allowedPlaces.length < LIMITS.places.items) after.allowedPlaces = [...after.allowedPlaces, to];
    else after.allowedPlaces = after.allowedPlaces.map((p) => (is(p, from) ? to : p));
  }
  if (after.blockedPlaces) after.blockedPlaces = after.blockedPlaces.filter((p) => !is(placeAlone(p), to));
  const label = after.label.trim();
  // The old town as a whole word only, any letter counting (accents too): «Zona rhodense» doesn't hold «Rho». Only
  // the first one is replaced, by the new town as typed (through a function, so a «$» in it is not a pattern)
  const word = from && new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(from)}(?![\\p{L}\\p{N}])`, 'iu');
  const renamed = word && word.test(label) ? label.replace(word, () => to) : to;
  after.label = !label || is(label, from) || renamed.length > LIMITS.areaLabel ? to : renamed;
}

// ---- CV text -------------------------------------------------------------------

/** What the AI knows of the person's work: the uploaded CVs, or «Il tuo CV» (#264) when they give no text */
export async function cvText(profile: Profile): Promise<string> {
  const uploaded = await uploadedCvText(profile);
  const written = uploaded ? null : cvDocOf(profile.id);
  return written ? cvDocText(written) : uploaded;
}

/** Plain text of the profile's uploaded CVs, as kept in the database (a CV not read yet is read now) */
export async function uploadedCvText(profile: Profile): Promise<string> {
  const parts: string[] = [];
  for (const file of profile.cvFiles) {
    const text = cvTextOf(profile.id, file) ?? (await readCvFile(profile.id, file));
    if (text) parts.push(text);
  }
  return parts
    .join('\n\n')
    .split('\n')
    .map((l) => l.replace(/\s{2,}/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** A Telegram channel: its numeric id ("-100…") or its public @name */
function chatId(v: string): string {
  const id = v.trim();
  if (!/^-?\d{5,20}$/.test(id) && !/^@[A-Za-z0-9_]{5,32}$/.test(id)) {
    throw new Invalid('notify.chatId: un numero (es. -1001234567890) oppure @nomecanale');
  }
  return id;
}
