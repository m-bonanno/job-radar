#!/usr/bin/env node
// Keeps private data and secrets out of the repository.
//
//   node scripts/check-safety.mjs --staged   before a commit (the husky pre-commit hook): the staged files
//   node scripts/check-safety.mjs --all      every tracked file (CI)
//
// It refuses: files from private/ or data/, .env files, databases and AI models; keys and tokens in the text;
// and, on a computer with profiles (in the database, or files of older releases in private/), their names, home
// address, phone and email (so a real candidate's data never ends up in code, tests, docs or screenshots' text). Exit code 1 when something is found.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

/** Paths that never belong in the repository */
const FORBIDDEN_PATHS = [
  [/^private\//, 'the private/ folder (CVs and profiles)'],
  [/^data\//, 'the data/ folder (database and timetables)'],
  [/(^|\/)\.env(\.(?!example$)[^/]*)?$/, 'a .env file (keys and passwords)'],
  [/\.(db|sqlite3?|db-wal|db-shm)$/i, 'a database'],
  [/\.gguf$/i, 'an AI model'],
];

/** Keys and tokens, by their usual shape */
const SECRETS = [
  [/\b\d{8,10}:[A-Za-z0-9_-]{35}\b/, 'Telegram bot token'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'],
  [/\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b/, 'GitHub token'],
  [/\bsk-[A-Za-z0-9_-]{24,}\b/, 'API key (sk-…)'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'AWS key'],
  // (on one line: an empty value followed by a comment is fine)
  [/^[ \t]*(JOOBLE_API_KEY|BRAVE_API_KEY|ADZUNA_APP_KEY|ADZUNA_APP_ID|TELEGRAM_BOT_TOKEN|LLM_API_KEY|UI_PASSWORD)[ \t]*=[ \t]*[^\s#]{6,}/m, 'key in a configuration file'],
];

/** Files where the owner's own name is expected (the licence) */
const NAME_OK = new Set(['LICENSE']);

/**
 * The local profiles: rows of the database's profiles table, and profile files (private/profiles/ of older
 * releases, and the ones waiting in private/.imported/ and private/.deleted/). Empty where there are none.
 */
function localProfiles(root) {
  const found = [];
  const readJson = (path) => {
    try {
      found.push(JSON.parse(readFileSync(path, 'utf8')));
    } catch {
      // not a profile
    }
  };
  const jsonIn = (dir) => (existsSync(dir) ? readdirSync(dir).filter((x) => x.endsWith('.json')).map((f) => join(dir, f)) : []);
  jsonIn(join(root, 'private', 'profiles')).forEach(readJson);
  for (const kept of ['.imported', '.deleted']) {
    const dir = join(root, 'private', kept);
    if (!existsSync(dir)) continue;
    for (const d of readdirSync(dir)) jsonIn(join(dir, d, 'profiles')).forEach(readJson);
  }
  const dbPath = join(root, 'data', 'job-radar.db');
  if (existsSync(dbPath)) {
    try {
      const db = new DatabaseSync(dbPath, { readOnly: true });
      try {
        const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'profiles'").get();
        if (has) for (const { data } of db.prepare('SELECT data FROM profiles').all()) found.push(JSON.parse(data));
      } finally {
        db.close();
      }
    } catch {
      // a database being written or from an older release: the files above still count
    }
  }
  return found;
}

/** Words of the local profiles that must not appear in the repository (empty where there are no profiles) */
export function personalTerms(root) {
  const terms = new Set();
  for (const p of localProfiles(root)) {
    if (!p || typeof p !== 'object') continue;
    // The full name, and each part of it that is long enough not to be an ordinary word
    if (typeof p.name === 'string' && p.name.trim()) {
      terms.add(p.name.trim());
      for (const w of p.name.trim().split(/\s+/)) if (w.length >= 5) terms.add(w);
    }
    const address = p.home?.address;
    if (typeof address === 'string' && address.trim()) {
      const street = address.split(',')[0].trim();
      terms.add(street);
      const bare = street.replace(/\s+\d+\w*$/, '').trim();
      if (bare.length >= 8) terms.add(bare);
    }
    for (const k of ['phone', 'email']) if (typeof p[k] === 'string' && p[k].trim().length >= 6) terms.add(p[k].trim());
  }
  return [...terms];
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The problems in a set of files ({ path, text }): forbidden paths, secrets, personal terms. Pure (tested).
 */
export function findProblems(files, personal = []) {
  const problems = [];
  const personalRe = personal.length ? new RegExp(`(^|[^\\p{L}\\p{N}])(${personal.map(escape).join('|')})(?![\\p{L}\\p{N}])`, 'iu') : null;
  for (const { path, text } of files) {
    for (const [re, what] of FORBIDDEN_PATHS) if (re.test(path)) problems.push(`${path}: ${what}`);
    if (text === null) continue;
    for (const [re, what] of SECRETS) if (re.test(text)) problems.push(`${path}: looks like it holds a ${what}`);
    if (personalRe && !NAME_OK.has(path) && personalRe.test(text)) problems.push(`${path}: holds a profile's personal data (name, address, phone or email)`);
  }
  return problems;
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });

/** Text of a file as committed (staged) or in the tree; null for binaries and big files */
function textOf(path, staged) {
  try {
    const buf = staged ? execFileSync('git', ['show', `:${path}`], { maxBuffer: 1 << 28 }) : readFileSync(path);
    if (buf.length > 2_000_000 || buf.includes(0)) return null;
    return buf.toString('utf8');
  } catch {
    return null; // deleted or unreadable
  }
}

function main() {
  const staged = process.argv.includes('--staged');
  const root = git('rev-parse', '--show-toplevel').trim();
  process.chdir(root);
  // -z: every name as it is, accents too
  const paths = (staged ? git('diff', '--cached', '-z', '--name-only', '--diff-filter=ACMR') : git('ls-files', '-z'))
    .split('\0').filter(Boolean);
  // This script and its test describe the patterns: they are not secrets
  const files = paths
    .filter((p) => p !== 'scripts/check-safety.mjs' && !p.endsWith('safety.test.ts'))
    .map((path) => ({ path, text: textOf(path, staged) }));
  const problems = findProblems(files, personalTerms(root));
  if (problems.length) {
    console.error('✖ Safety check: these can\'t go into the repository\n');
    for (const p of problems) console.error(`  - ${p}`);
    console.error('\nUnstage them (git restore --staged <file>) or take the data out of the text. For test data use the demo (npm run demo).');
    process.exit(1);
  }
  console.log(`✓ Safety check: ${files.length} files, no private data or keys`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
