-- A database at schema version 1 (before numbered migrations), as Job Radar 0.20.0 left it: the base schema
-- of db.ts without the columns of migrations 2-4, with one invented job, its match and an application.
-- Never edited when the schema changes: it is the old database an update starts from.

CREATE TABLE jobs (
    id            TEXT PRIMARY KEY,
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
  , company_key TEXT, details_tried_at TEXT, details_failures INTEGER NOT NULL DEFAULT 0, company_norm TEXT, facts TEXT, facts_at TEXT, facts_v INTEGER NOT NULL DEFAULT 1, posting_address TEXT, posting_lat REAL, posting_lon REAL, posting_checked_at TEXT, part_time INTEGER);
CREATE TABLE matches (
    job_id        TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    profile_id    TEXT NOT NULL,
    query         TEXT,
    status        TEXT NOT NULL,
    filter_reason TEXT,
    score         INTEGER,
    track         TEXT,
    reasons       TEXT,
    red_flags     TEXT,
    error         TEXT,
    scored_at     TEXT,
    user_state    TEXT NOT NULL DEFAULT 'new',
    notified_at   TEXT,
    created_at    TEXT NOT NULL, trust INTEGER, trust_notes TEXT, retry_after TEXT, telegram_message_id INTEGER, generation INTEGER NOT NULL DEFAULT 0, notify_error TEXT, attempts INTEGER NOT NULL DEFAULT 0, roles TEXT, distance_km REAL, distance_precise INTEGER NOT NULL DEFAULT 0, work_address TEXT, work_lat REAL, work_lon REAL, bus_minutes INTEGER, bus_key TEXT, letter TEXT, telegram_buttons INTEGER NOT NULL DEFAULT 0, applied_at TEXT, app_stage TEXT, app_notes TEXT, app_reminded_at TEXT,
    PRIMARY KEY (job_id, profile_id)
  );
CREATE TABLE source_status (
    source        TEXT PRIMARY KEY,
    last_run_at   TEXT,
    last_ok_at    TEXT,
    last_error    TEXT,
    last_found    INTEGER,
    last_new      INTEGER
  );
CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
CREATE TABLE companies (
    key         TEXT PRIMARY KEY,
    found       INTEGER NOT NULL,
    osm_name    TEXT,
    osm_type    TEXT,
    address     TEXT,
    checked_at  TEXT NOT NULL
  , lat REAL, lon REAL, lookup_v INTEGER NOT NULL DEFAULT 1);
CREATE TABLE area_places (
    key         TEXT PRIMARY KEY,
    data        TEXT NOT NULL,
    checked_at  TEXT NOT NULL
  );
CREATE TABLE geo_places (
    key         TEXT PRIMARY KEY,
    found       INTEGER NOT NULL,
    lat         REAL,
    lon         REAL,
    checked_at  TEXT NOT NULL
  );
CREATE TABLE company_info (
  key        TEXT PRIMARY KEY,
  info       TEXT NOT NULL,
  checked_at TEXT NOT NULL
);
CREATE INDEX jobs_dedup ON jobs (dedup_key);
CREATE INDEX matches_status ON matches (status);
CREATE INDEX jobs_company ON jobs (company_norm, first_seen_at);
CREATE INDEX jobs_first_seen ON jobs (first_seen_at);
CREATE INDEX matches_profile ON matches (profile_id);

INSERT INTO jobs (id, source, source_id, title, company, location, description, url, dedup_key, first_seen_at, company_norm)
VALUES ('freehire:v1-1', 'freehire', 'v1-1', 'Segretario/a', 'Rossi srl', 'Rho (MI)', 'Ufficio in centro, tempo pieno.',
        'https://freehire.me/api/v1/go/v1-1?src=web', 'segretario a|rossi|rho', '2026-01-10T08:00:00.000Z', 'rossi');
INSERT INTO matches (job_id, profile_id, query, status, score, reasons, user_state, created_at, applied_at, app_stage, app_notes)
VALUES ('freehire:v1-1', 'example', 'segretario/a', 'scored', 82, '["Esperienza in ufficio"]', 'applied',
        '2026-01-10T08:05:00.000Z', '2026-01-11T09:00:00.000Z', 'sent', 'Richiamare lunedì');
INSERT INTO source_status (source, last_run_at, last_ok_at, last_found, last_new)
VALUES ('freehire', '2026-01-10T08:00:00.000Z', '2026-01-10T08:00:00.000Z', 12, 1);
INSERT INTO settings (key, value) VALUES ('appVersion', '0.20.0');
PRAGMA user_version = 1;
