// The local database (node:sqlite, data/job-radar.db), one module per area in db/: the connection and its
// copies (connection.ts, backups.ts), the schema's numbered steps (migrations.ts), postings (jobs.ts), whether
// they are still open (expiry.ts), a job for a profile (matches.ts) and as the UI shows it (matchView.ts),
// employers (companies.ts), places (places.ts), workplaces (workplace.ts), source runs (sources.ts), counts
// (stats.ts), settings (settings.ts), the profiles and their CVs' text (profiles.ts), their photos
// (photos.ts), the pay of «La mia carriera» (career.ts), ratings and what the AI learned from them (ratings.ts), the
// bell's rows (notifications.ts), the «Posizione sbagliata?» reports (placeReports.ts) and the daily clean-up (prune.ts). Everything is imported from here.

export { normalize } from './text.ts';
export { db, DB_PATH, diskFull, openDatabase, schemaVersion } from './db/connection.ts';
export { SCHEMA_VERSION } from './db/migrations.ts';
export * from './db/backups.ts';
export * from './db/career.ts';
export * from './db/cloudAi.ts';
export * from './db/companies.ts';
export * from './db/expiry.ts';
export * from './db/jobs.ts';
export * from './db/matches.ts';
export * from './db/matchView.ts';
export * from './db/notifications.ts';
export * from './db/photos.ts';
export * from './db/placeReports.ts';
export * from './db/places.ts';
export * from './db/profiles.ts';
export * from './db/prune.ts';
export * from './db/ratings.ts';
export * from './db/settings.ts';
export * from './db/sources.ts';
export * from './db/stats.ts';
export * from './db/users.ts';
export * from './db/workplace.ts';
