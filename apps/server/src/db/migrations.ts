import type { DatabaseSync } from 'node:sqlite';
import { employerOf, isPartTime, ROLE_RENAMES } from '../../../../shared/rules.ts';
import type { JobFacts } from '../../../../shared/types.ts';
import { dedupKey, normalize, textKey } from '../text.ts';

// The schema as numbered steps: a database is at the step in its PRAGMA user_version, and each start runs the
// steps after it once, in order, each inside a transaction (an existing database is copied first:
// connection.ts). A released step is never edited: a schema change, or a one-time update of the stored rows,
// is a new step at the end.

/** Add a column unless the table has it already */
function addColumn(db: DatabaseSync, table: string, column: string, type: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

/**
 * Step 1: the schema as it was before numbered steps existed (0.17.0), frozen. Releases before 0.17.0 left
 * user_version at 0 with only some of these columns, so every part of it skips what is already there. It used
 * to run at every start: every release since 0.17.0 has all of it.
 */
function baseSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      id            TEXT PRIMARY KEY,          -- "<source>:<sourceId>"
      source        TEXT NOT NULL,
      source_id     TEXT NOT NULL,
      title         TEXT NOT NULL,
      company       TEXT,
      location      TEXT,
      description   TEXT,
      url           TEXT NOT NULL,
      posted_at     TEXT,
      salary        TEXT,
      contract      TEXT,
      dedup_key     TEXT NOT NULL,
      duplicate_of  TEXT,
      first_seen_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS jobs_dedup ON jobs (dedup_key);

    CREATE TABLE IF NOT EXISTS matches (
      job_id        TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
      profile_id    TEXT NOT NULL,
      query         TEXT,
      status        TEXT NOT NULL,             -- pending | filtered | scored | error
      filter_reason TEXT,
      score         INTEGER,
      track         TEXT,
      reasons       TEXT,                      -- JSON array
      red_flags     TEXT,                      -- JSON array
      error         TEXT,
      scored_at     TEXT,
      user_state    TEXT NOT NULL DEFAULT 'new',
      notified_at   TEXT,
      created_at    TEXT NOT NULL,
      PRIMARY KEY (job_id, profile_id)
    );
    CREATE INDEX IF NOT EXISTS matches_status ON matches (status);

    CREATE TABLE IF NOT EXISTS source_status (
      source        TEXT PRIMARY KEY,
      last_run_at   TEXT,
      last_ok_at    TEXT,
      last_error    TEXT,
      last_found    INTEGER,
      last_new      INTEGER
    );

    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    -- Company lookups on OpenStreetMap, cached
    CREATE TABLE IF NOT EXISTS companies (
      key         TEXT PRIMARY KEY,           -- normalized "<company>|<town>"
      found       INTEGER NOT NULL,
      osm_name    TEXT,
      osm_type    TEXT,
      address     TEXT,
      checked_at  TEXT NOT NULL
    );

    -- Districts and nearby towns of a profile's town (OpenStreetMap), JSON AreaPlaces, cached
    CREATE TABLE IF NOT EXISTS area_places (
      key         TEXT PRIMARY KEY,           -- normalized town | radius km
      data        TEXT NOT NULL,
      checked_at  TEXT NOT NULL
    );

    -- Job locations ("Rho (MI)") geocoded on OpenStreetMap, cached
    CREATE TABLE IF NOT EXISTS geo_places (
      key         TEXT PRIMARY KEY,           -- normalized location
      found       INTEGER NOT NULL,
      lat         REAL,
      lon         REAL,
      checked_at  TEXT NOT NULL
    );
  `);
  addColumn(db, 'matches', 'trust', 'INTEGER');
  addColumn(db, 'matches', 'trust_notes', 'TEXT');
  addColumn(db, 'matches', 'retry_after', 'TEXT');
  addColumn(db, 'jobs', 'company_key', 'TEXT');
  addColumn(db, 'matches', 'telegram_message_id', 'INTEGER');
  // Bumped whenever a match is (re)queued: a score computed for an older generation is dropped
  addColumn(db, 'matches', 'generation', 'INTEGER NOT NULL DEFAULT 0');
  // Last failed Telegram alert: the alert is retried later instead of being lost
  addColumn(db, 'matches', 'notify_error', 'TEXT');
  // Failed scoring attempts in a row (LLM down, timeouts): marked 'error' after a few
  addColumn(db, 'matches', 'attempts', 'INTEGER NOT NULL DEFAULT 0');
  // Full-description fetches (LinkedIn): when last tried and how many failed in a row
  addColumn(db, 'jobs', 'details_tried_at', 'TEXT');
  addColumn(db, 'jobs', 'details_failures', 'INTEGER NOT NULL DEFAULT 0');
  // normalize(company): counts postings per company through an index
  addColumn(db, 'jobs', 'company_norm', 'TEXT');
  // Roles the posting hires for (JSON array, from the LLM)
  addColumn(db, 'matches', 'roles', 'TEXT');
  // Straight-line distance from the profile's home; precise = measured to the company's address
  addColumn(db, 'matches', 'distance_km', 'REAL');
  addColumn(db, 'matches', 'distance_precise', 'INTEGER NOT NULL DEFAULT 0');
  // Company position from OpenStreetMap
  addColumn(db, 'companies', 'lat', 'REAL');
  addColumn(db, 'companies', 'lon', 'REAL');
  // Details read off the posting by the LLM (JSON JobFacts) and when it was tried (set on failure too)
  addColumn(db, 'jobs', 'facts', 'TEXT');
  addColumn(db, 'jobs', 'facts_at', 'TEXT');
  // Version of the prompt the facts were read with (older ones are read again while idle)
  addColumn(db, 'jobs', 'facts_v', 'INTEGER NOT NULL DEFAULT 1');
  // How the company was looked up: 2 = also by name alone around the job's town (older misses are retried)
  addColumn(db, 'companies', 'lookup_v', 'INTEGER NOT NULL DEFAULT 1');
  // Workplace address written in the posting (read by the LLM, checked word for word), and when it was looked for
  addColumn(db, 'jobs', 'posting_address', 'TEXT');
  addColumn(db, 'jobs', 'posting_lat', 'REAL');
  addColumn(db, 'jobs', 'posting_lon', 'REAL');
  addColumn(db, 'jobs', 'posting_checked_at', 'TEXT');
  // Part-time job (contract, title or description say so): 1/0, null = not computed yet
  addColumn(db, 'jobs', 'part_time', 'INTEGER');
  // Workplace address typed by the user for this job, with its position
  addColumn(db, 'matches', 'work_address', 'TEXT');
  addColumn(db, 'matches', 'work_lat', 'REAL');
  addColumn(db, 'matches', 'work_lon', 'REAL');
  // Door-to-door minutes by bus with the profile's default hours, and what it was computed for
  addColumn(db, 'matches', 'bus_minutes', 'INTEGER');
  addColumn(db, 'matches', 'bus_key', 'TEXT');
  // Cover letter written for this job (JSON CoverLetter)
  addColumn(db, 'matches', 'letter', 'TEXT');
  // What public pages say about a company (JSON CompanyInfo), by the same key as companies
  db.exec(`CREATE TABLE IF NOT EXISTS company_info (
    key        TEXT PRIMARY KEY,
    info       TEXT NOT NULL,
    checked_at TEXT NOT NULL
  )`);
  // 1 when the job's Telegram message has its own buttons (not a daily summary or an old message)
  addColumn(db, 'matches', 'telegram_buttons', 'INTEGER NOT NULL DEFAULT 0');
  // Application follow-up: when it was sent, where it stands, the user's notes, the reminder sent
  addColumn(db, 'matches', 'applied_at', 'TEXT');
  addColumn(db, 'matches', 'app_stage', 'TEXT');
  addColumn(db, 'matches', 'app_notes', 'TEXT');
  addColumn(db, 'matches', 'app_reminded_at', 'TEXT');
  // The indexes the lists need
  db.exec(`
    CREATE INDEX IF NOT EXISTS jobs_company ON jobs (company_norm, first_seen_at);
    CREATE INDEX IF NOT EXISTS jobs_first_seen ON jobs (first_seen_at);
    CREATE INDEX IF NOT EXISTS matches_profile ON matches (profile_id);
  `);
}

export const MIGRATIONS: { version: number; name: string; up: (db: DatabaseSync) => void }[] = [
  { version: 1, name: 'schema before numbered migrations', up: baseSchema },
  {
    version: 2,
    name: 'health, prompt version, reminder snooze',
    up: (db) => {
      // Source runs in a row that found nothing (a source that changed its format fails silently)
      addColumn(db, 'source_status', 'zero_runs', 'INTEGER NOT NULL DEFAULT 0');
      // Version of the scoring prompt a match was scored with
      addColumn(db, 'matches', 'prompt_v', 'INTEGER');
      // "Ricordamelo più avanti" on a follow-up reminder: the next one goes out after this
      addColumn(db, 'matches', 'app_remind_after', 'TEXT');
    },
  },
  {
    version: 3,
    name: 'full text of postings read from their page',
    up: (db) => {
      // 1 when the description is the posting's full text read from its own page (not the source's excerpt)
      addColumn(db, 'jobs', 'full_text', 'INTEGER NOT NULL DEFAULT 0');
    },
  },
  {
    version: 4,
    name: 'freehire links say they come from the app',
    up: (db) => {
      // freehire's redirects count clicks by origin: the app's links are `src=api`, not freehire's own `web`
      db.exec(`UPDATE jobs SET url = replace(url, 'src=web', 'src=api')
               WHERE source = 'freehire' AND url LIKE 'https://freehire.me/api/v1/go/%src=web%'`);
    },
  },
  {
    version: 5,
    name: 'alerts over the hourly cap kept until summarized',
    up: (db) => {
      // 1 = good enough for an alert but over the hourly cap: counted in the next "N more" message
      addColumn(db, 'matches', 'notify_deferred', 'INTEGER NOT NULL DEFAULT 0');
    },
  },
  {
    version: 6,
    name: 'one-time updates that used to run at every start',
    up: (db) => {
      // Applications marked before the follow-up existed: dated when the job was found, no reminder for them
      db.exec(`UPDATE matches SET applied_at = created_at, app_stage = 'sent', app_reminded_at = created_at
               WHERE user_state = 'applied' AND applied_at IS NULL`);
      // Role labels were feminine before they became "/a" forms
      const old = Object.keys(ROLE_RENAMES);
      const rows = db.prepare(`SELECT job_id, profile_id, roles FROM matches WHERE roles IS NOT NULL`).all() as {
        job_id: string; profile_id: string; roles: string;
      }[];
      const setRoles = db.prepare('UPDATE matches SET roles = ? WHERE job_id = ? AND profile_id = ?');
      for (const r of rows) {
        const roles = JSON.parse(r.roles) as string[];
        if (!roles.some((x) => old.includes(x))) continue;
        setRoles.run(JSON.stringify(roles.map((x) => ROLE_RENAMES[x] ?? x)), r.job_id, r.profile_id);
      }
      // Jobs stored before company_norm and part_time were set on insert
      const noNorm = db.prepare('SELECT id, company FROM jobs WHERE company_norm IS NULL AND company IS NOT NULL').all() as {
        id: string; company: string;
      }[];
      const setNorm = db.prepare('UPDATE jobs SET company_norm = ? WHERE id = ?');
      for (const r of noNorm) setNorm.run(normalize(r.company), r.id);
      const noPartTime = db.prepare('SELECT id, title, contract, description FROM jobs WHERE part_time IS NULL').all() as {
        id: string; title: string; contract: string | null; description: string | null;
      }[];
      const setPartTime = db.prepare('UPDATE jobs SET part_time = ? WHERE id = ?');
      for (const r of noPartTime) setPartTime.run(isPartTime(r) ? 1 : 0, r.id);
    },
  },
  {
    version: 7,
    name: 'the filters\' verdict as a rule and a value',
    up: (db) => {
      // The rule that discarded a job and the word or place that decided it (FilterResult): the UI words it, and
      // the excluded words are counted by it. filter_reason keeps the text, for older versions.
      addColumn(db, 'matches', 'filter_kind', 'TEXT');
      addColumn(db, 'matches', 'filter_value', 'TEXT');
      // The reasons stored so far, as the filters worded them until now (a text that matches none stays as it is)
      const rules: [RegExp, string][] = [
        [/^Escluso: contiene "(.*)"$/s, 'keyword'],
        [/^Zona esclusa: (.*)$/s, 'blocked-place'],
        [/^Sede in zona esclusa: (.*)$/s, 'blocked-in-text'],
        [/^Da remoto ma all'estero: (.*)$/s, 'abroad'],
        [/^Da remoto fuori dalla zona scelta: (.*)$/s, 'outside-remote-area'],
        [/^Non da remoto: (.*)$/s, 'not-remote'],
        [/^Fuori zona: (.*)$/s, 'out-of-area'],
      ];
      // One pass over the rows (a reason per town would make one table scan each)
      const rows = db.prepare('SELECT rowid AS id, filter_reason AS reason FROM matches WHERE filter_reason IS NOT NULL').all() as {
        id: number; reason: string;
      }[];
      const set = db.prepare('UPDATE matches SET filter_kind = ?, filter_value = ? WHERE rowid = ?');
      for (const { id, reason } of rows) {
        for (const [re, kind] of rules) {
          const m = re.exec(reason);
          if (!m) continue;
          set.run(kind, m[1]!, id);
          break;
        }
      }
    },
  },
  {
    version: 8,
    name: 'postings that leave the employer unnamed',
    up: (db) => {
      // 1: the rules found the employer left unnamed by a publisher that may not do so («Azienda non indicata»,
      // judge.ts). Matches scored before stay 0 until they are scored again.
      addColumn(db, 'matches', 'anonymous', 'INTEGER NOT NULL DEFAULT 0');
    },
  },
  {
    version: 9,
    name: 'the same posting under another name',
    up: (db) => {
      // The title, town and opening words of the text (textKey): a posting seen under another name is a duplicate of
      // the first one (jobs.ts). Filled for the jobs stored so far, so the next copy finds them.
      addColumn(db, 'jobs', 'text_key', 'TEXT');
      db.exec('CREATE INDEX IF NOT EXISTS jobs_text_key ON jobs (text_key)');
      const rows = db.prepare('SELECT id, title, location, description FROM jobs').all() as {
        id: string; title: string; location: string | null; description: string | null;
      }[];
      const set = db.prepare('UPDATE jobs SET text_key = ? WHERE id = ?');
      for (const r of rows) {
        const key = textKey(r.title, r.location, r.description);
        if (key) set.run(key, r.id);
      }
    },
  },
  {
    version: 10,
    name: 'walking can beat the bus',
    up: (db) => {
      // The card's travel minutes may be on foot (walking all the way is the recommended way). The ones stored so far
      // never considered it: computed again (workplace.ts) by forgetting what they were computed for
      addColumn(db, 'matches', 'bus_walk', 'INTEGER NOT NULL DEFAULT 0');
      db.exec('UPDATE matches SET bus_key = NULL WHERE bus_key IS NOT NULL');
    },
  },
  {
    version: 11,
    name: 'the same posting with its title or company written another way',
    up: (db) => {
      // The key leaves out the province code at the end of a title and the company's legal form or «Italia» (dedupKey);
      // some stored before the town was in it have none. Every key is written again, so the next copy finds them.
      const rows = db.prepare('SELECT id, title, company, location, duplicate_of, first_seen_at FROM jobs ORDER BY first_seen_at, id')
        .all() as { id: string; title: string; company: string | null; location: string | null; duplicate_of: string | null; first_seen_at: string }[];
      const setKey = db.prepare('UPDATE jobs SET dedup_key = ? WHERE id = ?');
      const matchesOf = db.prepare('SELECT profile_id, user_state, telegram_message_id FROM matches WHERE job_id = ?');
      const hasMatch = db.prepare('SELECT 1 FROM matches WHERE job_id = ? AND profile_id = ?');
      const merge = db.prepare('UPDATE jobs SET duplicate_of = ? WHERE id = ?');
      const drop = db.prepare('DELETE FROM matches WHERE job_id = ?');
      // Copies already stored become duplicates of the first one, as a new copy would (within the 30 days jobs.ts
      // looks back), when nobody saw them: each of their matches still «new», never sent to Telegram, and the first
      // copy has one for the same profile. Else they stay (a later copy would otherwise give the first one a new
      // match, scored and maybe sent again).
      const first = new Map<string, { id: string; at: number }>();
      for (const r of rows) {
        const key = dedupKey(r.id, r.title, r.company, r.location);
        setKey.run(key, r.id);
        if (r.duplicate_of !== null || key === r.id) continue;
        const at = Date.parse(r.first_seen_at);
        const head = first.get(key);
        if (!head || at - head.at > 30 * 86_400_000) {
          first.set(key, { id: r.id, at });
          continue;
        }
        const matches = matchesOf.all(r.id) as { profile_id: string; user_state: string; telegram_message_id: number | null }[];
        if (!matches.every((m) => m.user_state === 'new' && m.telegram_message_id === null && hasMatch.get(head.id, m.profile_id))) continue;
        drop.run(r.id);
        merge.run(head.id, r.id);
      }
    },
  },
  {
    version: 12,
    name: 'the branch near the place a posting names',
    up: (db) => {
      // The district or village of the area a posting names (workplace.ts), and the key of the employer's branch there
      // in companies (company.ts findBranch)
      addColumn(db, 'jobs', 'place_name', 'TEXT');
      addColumn(db, 'jobs', 'place_lat', 'REAL');
      addColumn(db, 'jobs', 'place_lon', 'REAL');
      addColumn(db, 'jobs', 'branch_key', 'TEXT');
    },
  },
  {
    version: 13,
    name: 'ratings and what the AI learns from them',
    up: (db) => {
      // «Ti piace?»: a profile's rating of a posting, with what the posting was at that moment (it outlives the job,
      // which the daily clean-up removes: no foreign key). A posting hidden with «Non mi interessa» has a row too.
      db.exec(`
        CREATE TABLE IF NOT EXISTS ratings (
          profile_id  TEXT NOT NULL,
          job_id      TEXT NOT NULL,
          stars       INTEGER,
          hidden      INTEGER NOT NULL DEFAULT 0,
          reasons     TEXT NOT NULL DEFAULT '[]',
          note        TEXT,
          rated_at    TEXT NOT NULL,
          title       TEXT NOT NULL,
          employer    TEXT,
          town        TEXT,
          roles       TEXT NOT NULL DEFAULT '[]',
          pay         TEXT,
          distance_km REAL,
          score       INTEGER,
          PRIMARY KEY (profile_id, job_id)
        );
        CREATE INDEX IF NOT EXISTS ratings_rated_at ON ratings (profile_id, rated_at);

        -- «Cosa ho imparato dai tuoi voti»: one row per profile
        CREATE TABLE IF NOT EXISTS taste (
          profile_id  TEXT PRIMARY KEY,
          summary     TEXT,
          own         TEXT,
          built_from  INTEGER NOT NULL DEFAULT 0,
          updated_at  TEXT,
          learned_at  TEXT,
          reset_at    TEXT,
          rescored_at TEXT,
          rescore_due INTEGER NOT NULL DEFAULT 0
        );
      `);
      // A score in two parts: the fit (the AI and the rules) and how far what the ratings taught moved it. The scores
      // so far had no ratings behind them: their fit is the score.
      addColumn(db, 'matches', 'fit_score', 'INTEGER');
      addColumn(db, 'matches', 'taste_shift', 'INTEGER');
      addColumn(db, 'matches', 'taste_note', 'TEXT');
      db.exec('UPDATE matches SET fit_score = score WHERE score IS NOT NULL AND fit_score IS NULL');
    },
  },
  {
    version: 14,
    name: 'profiles and the text of their cvs in the database',
    up: (db) => {
      // The profiles, under random ids, as the JSON they were in private/profiles/ (validated by profiles.ts), and
      // the text read from each CV. The files of private/profiles/ come in at the next start (profileImport.ts):
      // reading a PDF's text and moving files can't be part of a step. legacy_id is the id a file had, made from
      // the person's name: an imported file is never imported again, and Telegram buttons sent before still work.
      db.exec(`
        CREATE TABLE IF NOT EXISTS profiles (
          id         TEXT PRIMARY KEY,
          data       TEXT NOT NULL,
          legacy_id  TEXT UNIQUE,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS cv_files (
          profile_id TEXT NOT NULL,
          file       TEXT NOT NULL,
          text       TEXT NOT NULL,
          chars      INTEGER NOT NULL,
          added_at   TEXT NOT NULL,
          PRIMARY KEY (profile_id, file)
        );
      `);
    },
  },
  {
    version: 15,
    name: 'the people of the household, their sessions and whose each profile is',
    up: (db) => {
      // Used only with AUTH_MODE=household (auth.ts). A PIN is kept only as its argon2id hash, a session only as
      // the SHA-256 of its token. The profiles that exist get an owner when the first person is created.
      db.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id         TEXT PRIMARY KEY,
          name       TEXT NOT NULL,
          pin_hash   TEXT,
          role       TEXT NOT NULL CHECK (role IN ('admin', 'member')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY,
          user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          renewed_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
        ALTER TABLE profiles ADD COLUMN user_id TEXT REFERENCES users (id) ON DELETE SET NULL;
      `);
    },
  },
  {
    version: 16,
    name: 'reports of a wrong workplace, distance or bus time, with what the app used',
    up: (db) => {
      // «Posizione sbagliata?» (#110). The posting's title, company and town, and what the app used, are copied:
      // a report outlives the posting, so each case can be reviewed later. The home's position is never copied.
      db.exec(`
        CREATE TABLE IF NOT EXISTS place_reports (
          id               INTEGER PRIMARY KEY AUTOINCREMENT,
          profile_id       TEXT NOT NULL,
          job_id           TEXT NOT NULL,
          created_at       TEXT NOT NULL,
          wrong_place      INTEGER NOT NULL DEFAULT 0,
          wrong_km         INTEGER NOT NULL DEFAULT 0,
          wrong_bus        INTEGER NOT NULL DEFAULT 0,
          right_address    TEXT,
          note             TEXT,
          title            TEXT NOT NULL,
          company          TEXT,
          location         TEXT,
          work_source      TEXT,
          work_address     TEXT,
          work_lat         REAL,
          work_lon         REAL,
          work_approximate INTEGER,
          place_name       TEXT,
          lookup_v         INTEGER,
          distance_km      REAL,
          distance_precise INTEGER,
          bus_minutes      INTEGER,
          bus_walk         INTEGER,
          home_point       TEXT,
          closed_at        TEXT
        );
        CREATE INDEX IF NOT EXISTS place_reports_profile ON place_reports (profile_id, job_id);
      `);
    },
  },
  {
    version: 17,
    name: 'the AI on the internet a profile can choose, its calls, and the model behind each score',
    up: (db) => {
      // A profile without a profile_ai row uses the AI on this computer. The key is kept sealed (secretBox.ts);
      // ai_usage counts the calls and their cost per day, profile and model.
      db.exec(`
        CREATE TABLE IF NOT EXISTS profile_ai (
          profile_id TEXT PRIMARY KEY REFERENCES profiles (id) ON DELETE CASCADE,
          provider   TEXT NOT NULL,
          model      TEXT NOT NULL,
          key_sealed TEXT NOT NULL,
          key_hint   TEXT NOT NULL,
          problem    TEXT,
          problem_at TEXT,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS ai_usage (
          day         TEXT NOT NULL,
          profile_id  TEXT NOT NULL,
          model       TEXT NOT NULL,
          calls       INTEGER NOT NULL DEFAULT 0,
          input       INTEGER NOT NULL DEFAULT 0,
          output      INTEGER NOT NULL DEFAULT 0,
          cache_read  INTEGER NOT NULL DEFAULT 0,
          cache_write INTEGER NOT NULL DEFAULT 0,
          cost        REAL NOT NULL DEFAULT 0,
          PRIMARY KEY (day, profile_id, model)
        );
        ALTER TABLE matches ADD COLUMN model TEXT;
      `);
    },
  },
  {
    version: 18,
    name: 'a household key for the AI on the internet, and the profiles an admin lets use it',
    up: (db) => {
      // household_ai: one key per provider, set by an admin in Impostazioni, sealed like a profile's (secretBox.ts).
      // household_ai_grants: the profiles that may choose it. profile_ai.key_from says whose key a profile uses: its
      // own ('own', key_sealed holds it) or the household's ('household', key_sealed and key_hint empty).
      db.exec(`
        CREATE TABLE IF NOT EXISTS household_ai (
          provider   TEXT PRIMARY KEY,
          key_sealed TEXT NOT NULL,
          key_hint   TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS household_ai_grants (
          profile_id TEXT PRIMARY KEY REFERENCES profiles (id) ON DELETE CASCADE,
          granted_at TEXT NOT NULL
        );
        ALTER TABLE profile_ai ADD COLUMN key_from TEXT NOT NULL DEFAULT 'own';
      `);
    },
  },
  {
    version: 19,
    name: 'whether a posting is still open: its last day to apply, when its source closed it, and postings put back',
    up: (db) => {
      // Each copy of a posting keeps what its own source said: apply_by, the last day to apply (freehire); closed_at,
      // when it closed; open_checked_at, when freehire was last asked. matches.reopened_at: when the user took the
      // match out of «Scaduti», after which Job Radar no longer moves it there by itself (expiry.ts). The index
      // finds a posting's copies.
      db.exec(`
        ALTER TABLE jobs ADD COLUMN apply_by TEXT;
        ALTER TABLE jobs ADD COLUMN closed_at TEXT;
        ALTER TABLE jobs ADD COLUMN open_checked_at TEXT;
        ALTER TABLE matches ADD COLUMN reopened_at TEXT;
        CREATE INDEX IF NOT EXISTS jobs_duplicate_of ON jobs (duplicate_of) WHERE duplicate_of IS NOT NULL;
      `);
    },
  },
  {
    version: 20,
    name: 'what each rated posting says, as numbers, to find the rated postings most like a new one',
    up: (db) => {
      // vector: the rated posting's text turned into numbers by the comparing model (embeddings.ts), float32 in a
      // BLOB; vector_model: the model that made them (another model's are made again). Null until made.
      db.exec(`
        ALTER TABLE ratings ADD COLUMN vector BLOB;
        ALTER TABLE ratings ADD COLUMN vector_model TEXT;
      `);
    },
  },
  {
    version: 21,
    name: 'part-time read again: in a description only a week of hours counts, not a shift or a course',
    up: (db) => {
      // isPartTime since #169: «turni di 12 ore» or «corso di 20 ore» no longer make a posting part-time,
      // which moved its assumed shift (Come arrivare) and its pay reading
      const jobs = db.prepare('SELECT id, title, contract, description, part_time FROM jobs').all() as {
        id: string; title: string; contract: string | null; description: string | null; part_time: number | null;
      }[];
      const set = db.prepare('UPDATE jobs SET part_time = ? WHERE id = ?');
      for (const r of jobs) {
        const now = isPartTime(r) ? 1 : 0;
        if (now !== r.part_time) set.run(now, r.id);
      }
    },
  },
  {
    version: 22,
    name: 'whether a source still lists a posting: when it last did, and since when it no longer does',
    up: (db) => {
      // Each copy keeps what its own source answered (expiry.ts, #240): open_listed_at, when it last said it still
      // lists the posting; open_missing_at, since when it no longer finds it (freehire's 404, Adzuna's search by the
      // exact title). Both null until asked; an answer that concludes nothing changes neither.
      db.exec(`
        ALTER TABLE jobs ADD COLUMN open_listed_at TEXT;
        ALTER TABLE jobs ADD COLUMN open_missing_at TEXT;
      `);
    },
  },
  {
    version: 23,
    name: 'a staffing agency read as the employer is the publisher: the lookups made for it leave the posting',
    up: (db) => {
      // employerOf since #232: a staffing agency the AI named as the employer published the posting for a client it
      // doesn't name (unless the job is one of its recruiters'). A posting with a company_key had an employer when it
      // was checked; one that has none now loses the lookups made for it, the agency's office and website (the company
      // check leaves a new posting without them the same way). Its distance is worked out again as the app starts
      // (initDistances), without the agency's office. The scores stay: what the card says is worked out when read, and
      // the AI was told then that the agency's real employer is a client (describeCheck, for a listed agency)
      const jobs = db.prepare('SELECT id, title, company, facts FROM jobs WHERE company_key IS NOT NULL AND facts IS NOT NULL').all() as {
        id: string; title: string; company: string | null; facts: string;
      }[];
      const forget = db.prepare('UPDATE jobs SET company_key = NULL, branch_key = NULL WHERE id = ?');
      for (const j of jobs) {
        if (employerOf({ company: j.company, facts: JSON.parse(j.facts) as JobFacts, title: j.title }).employer === null) forget.run(j.id);
      }
    },
  },
  {
    version: 24,
    name: 'the questions for the interview the profile\'s AI wrote for a job',
    up: (db) => {
      // «Preparati al colloquio» (#268): JSON InterviewPrep, like the cover letter; null until asked for
      addColumn(db, 'matches', 'interview', 'TEXT');
    },
  },
  {
    version: 25,
    name: 'the CV as fields, one per profile',
    up: (db) => {
      // «Il tuo CV» (#264): JSON CvDoc, saved from Profilo → Chi sei; deleted with the profile (forgetProfileRows)
      db.exec(`
        CREATE TABLE IF NOT EXISTS cv_docs (
          profile_id TEXT PRIMARY KEY,
          doc        TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 26,
    name: 'the address on the employer\'s own website, placed on the map',
    up: (db) => {
      // #110: for an employer the map doesn't know, the address its website writes (workplace.ts lookupSiteAddress)
      addColumn(db, 'companies', 'site_address', 'TEXT');
      addColumn(db, 'companies', 'site_lat', 'REAL');
      addColumn(db, 'companies', 'site_lon', 'REAL');
      addColumn(db, 'companies', 'site_checked', 'TEXT');
    },
  },
  {
    version: 27,
    name: 'where the source took a posting from',
    up: (db) => {
      // freehire's own source of a posting ("whatjobs-it"): one that only gathers postings gets a note on the card
      addColumn(db, 'jobs', 'via', 'TEXT');
    },
  },
  {
    version: 28,
    name: 'a monthly spending limit for the AI on the internet',
    up: (db) => {
      // In dollars, as ai_usage counts the cost. household_ai_grants.monthly_limit: set by an admin for a profile's
      // use of the household's key (NULL: none). ai_limits: the one a person sets for their own key, kept when the
      // profile goes back to the AI on this computer (profile_ai's row goes, with the key).
      addColumn(db, 'household_ai_grants', 'monthly_limit', 'REAL');
      db.exec(`
        CREATE TABLE IF NOT EXISTS ai_limits (
          profile_id TEXT PRIMARY KEY REFERENCES profiles (id) ON DELETE CASCADE,
          monthly    REAL NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 29,
    name: 'the notifications of the bell in the header',
    up: (db) => {
      // One row per thing the bell tells (#262). profile_id NULL: for whoever manages Job Radar (an update, a
      // problem). key: what the row is about, so the same thing isn't told twice. matches.bell_at: the posting was
      // counted in a «annunci nuovi» row, so a new score of it (a rescore) doesn't count it again.
      addColumn(db, 'matches', 'bell_at', 'TEXT');
      db.exec(`
        CREATE TABLE IF NOT EXISTS notifications (
          id         INTEGER PRIMARY KEY,
          profile_id TEXT REFERENCES profiles (id) ON DELETE CASCADE,
          kind       TEXT NOT NULL,
          key        TEXT NOT NULL,
          text       TEXT NOT NULL,
          count      INTEGER NOT NULL DEFAULT 1,
          target     TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          read_at    TEXT,
          ended_at   TEXT
        );
        CREATE UNIQUE INDEX IF NOT EXISTS notifications_key ON notifications (profile_id, key) WHERE profile_id IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS notifications_manage_key ON notifications (key) WHERE profile_id IS NULL;
        CREATE INDEX IF NOT EXISTS notifications_updated ON notifications (updated_at);
      `);
    },
  },
  {
    version: 30,
    name: 'a photo for a profile',
    up: (db) => {
      // #337: one per profile, a square JPEG of at most 512 points without the file's hidden data (photo.ts); deleted
      // with the profile (forgetProfileRows)
      db.exec(`
        CREATE TABLE IF NOT EXISTS profile_photos (
          profile_id TEXT PRIMARY KEY,
          jpeg       BLOB NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 31,
    name: 'the pay of a career',
    up: (db) => {
      // #338: «La mia carriera» (shared/career.ts), apart from the CV and the profile, which reach the AI, the CSV and
      // Telegram; deleted with the profile (forgetProfileRows)
      db.exec(`
        CREATE TABLE IF NOT EXISTS career (
          profile_id TEXT PRIMARY KEY,
          doc        TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 32,
    name: 'the next interview',
    up: (db) => {
      // #377: when an application's interview is and how, with what its reminders need (matches.ts, StoredInterview).
      // Not `interview`, which holds the AI's questions
      addColumn(db, 'matches', 'app_interview', 'TEXT');
    },
  },
];

export const SCHEMA_VERSION = MIGRATIONS.at(-1)!.version;

/** Run the steps the database hasn't had yet; `beforeFirst` is called once, before the first one that runs */
export function migrate(db: DatabaseSync, beforeFirst: () => void): void {
  const version = () => (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  let first = true;
  for (const m of MIGRATIONS) {
    if (m.version <= version()) continue;
    if (first) beforeFirst();
    first = false;
    db.exec('BEGIN');
    try {
      m.up(db);
      db.exec(`PRAGMA user_version = ${m.version}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      // Named, with what failed as its cause: the desktop app tells a failed step from a damaged file (connection.ts)
      const failed = new Error(`Database migration ${m.version} (${m.name}) failed: ${err instanceof Error ? err.message : err}`, { cause: err });
      failed.name = 'MigrationError';
      throw failed;
    }
  }
}
