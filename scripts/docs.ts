// The reference parts of docs/ written from the code: `npm run docs` (from the repository root), after changing a
// route, a live event or a migration.
//
// - docs/api.md: every JSON call of ApiRoutes and every live event of ServerEvents (shared/api.ts), and the other
//   routes the server registers (apps/server/src/routes/*.ts: downloads, the live connection);
// - docs/data-model.md: the migrations, and every table, column and index of a new database brought to the current
//   schema by apps/server/src/db/migrations.ts (in memory: the app's own database is never opened).
//
// Each part goes between its markers, `<!-- generated:<name> … -->` and `<!-- end generated:<name> -->`; the rest
// of the page is written by hand. Inside the schema part two things are hand-written too and kept when the script
// runs again: the paragraph under a table's heading and the «Meaning» cell of each column (a new column gets
// "TODO", which the test refuses). apps/server/test/docs.test.ts fails when a page differs from what this script
// writes, so `npm test` catches docs that no longer match the code.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { migrate, MIGRATIONS } from '../apps/server/src/db/migrations.ts';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const API_TS = resolve(ROOT, 'shared/api.ts');
const ROUTES_DIR = resolve(ROOT, 'apps/server/src/routes');
export const API_MD = resolve(ROOT, 'docs/api.md');
export const DATA_MODEL_MD = resolve(ROOT, 'docs/data-model.md');

/** What a column without a hand-written meaning shows (the test refuses it) */
export const TODO = 'TODO';

// ---- reading TypeScript declarations as text ------------------------------------------------------------------

interface Member {
  /** The member's name, without quotes */
  name: string;
  /** Its type as written, comments included */
  type: string;
  /** The JSDoc right above it, on one line */
  doc: string;
  /** The `//` section comment that comes before it at this level, if any */
  section: string;
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const jsdoc = (text: string) => oneLine(text.replace(/^\/\*\*|\*\/$/g, '').replace(/^\s*\*/gm, ''));

/** The text between the braces of `export interface <name> {` */
function interfaceBody(source: string, name: string): string {
  const start = source.indexOf(`export interface ${name} {`);
  if (start < 0) throw new Error(`interface ${name} not found`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(open + 1, i);
  }
  throw new Error(`interface ${name} is not closed`);
}

/**
 * The members of a type literal's body (`a: string; /** doc *\/ 'b c': { … };`), split at the top level: nested
 * braces, brackets, angle brackets, strings and comments are skipped over
 */
export function members(body: string): Member[] {
  const out: Member[] = [];
  let doc = '';
  let section = '';
  let i = 0;
  const skipSpace = () => {
    while (i < body.length && /\s/.test(body[i]!)) i++;
  };
  while (i < body.length) {
    skipSpace();
    if (i >= body.length) break;
    if (body.startsWith('/**', i)) {
      const end = body.indexOf('*/', i) + 2;
      doc = jsdoc(body.slice(i, end));
      i = end;
      continue;
    }
    if (body.startsWith('//', i)) {
      const end = body.indexOf('\n', i);
      section = oneLine(body.slice(i + 2, end < 0 ? body.length : end));
      i = end < 0 ? body.length : end;
      continue;
    }
    // The name: quoted or bare, then an optional ? and the colon
    const head = /^(?:'([^']*)'|"([^"]*)"|(\w+))\??\s*:/.exec(body.slice(i));
    if (!head) throw new Error(`can't read a member at: ${body.slice(i, i + 60)}`);
    i += head[0].length;
    const start = i;
    let depth = 0;
    while (i < body.length) {
      const c = body[i]!;
      if (c === "'" || c === '"' || c === '`') {
        i = body.indexOf(c, i + 1) + 1;
        continue;
      }
      if (body.startsWith('/*', i)) {
        i = body.indexOf('*/', i) + 2;
        continue;
      }
      if (body.startsWith('//', i)) {
        i = body.indexOf('\n', i);
        continue;
      }
      if (body.startsWith('=>', i)) {
        i += 2;
        continue;
      }
      if ('{[(<'.includes(c)) depth++;
      else if ('}])>'.includes(c)) depth--;
      else if (c === ';' && depth === 0) break;
      i++;
    }
    out.push({ name: head[1] ?? head[2] ?? head[3]!, type: body.slice(start, i).trim(), doc, section });
    doc = '';
    i++;
  }
  return out;
}

/** A type as one line of code, without its comments */
const typeText = (type: string) =>
  oneLine(type.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')).replace(/;\s*}/g, ' }').replace(/;$/, '');

/** An object literal type without its braces ("a: string; b?: number"), anything else as it is */
function fields(type: string): string {
  const text = typeText(type);
  return text.startsWith('{') && text.endsWith('}') ? text.slice(1, -1).trim() : text;
}

/** The JSDoc of an object literal's fields: "`q`: Words to look for" */
function fieldDocs(type: string): string[] {
  const text = type.trim();
  if (!text.startsWith('{')) return [];
  return members(text.slice(1, -1)).filter((m) => m.doc).map((m) => `\`${m.name}\`: ${m.doc}`);
}

// ---- the API ---------------------------------------------------------------------------------------------------

export interface ApiRouteDoc {
  method: string;
  path: string;
  section: string;
  query: string;
  body: string;
  reply: string;
  notes: string;
}

/** Every route of ApiRoutes in shared/api.ts, in the order written there */
export function apiRoutes(source = readFileSync(API_TS, 'utf8')): ApiRouteDoc[] {
  return members(interfaceBody(source, 'ApiRoutes')).map((m) => {
    const [method, path] = m.name.split(' ') as [string, string];
    const parts = Object.fromEntries(members(m.type.trim().slice(1, -1))
      .map((p) => [p.name, p.type]));
    const notes = [m.doc, ...fieldDocs(parts.query ?? ''), ...fieldDocs(parts.body ?? '')].filter(Boolean).join('. ');
    return {
      method, path, section: m.section,
      query: parts.query ? fields(parts.query) : '',
      body: parts.body ? fields(parts.body) : '',
      reply: typeText(parts.reply ?? ''),
      notes,
    };
  });
}

export interface EventDoc {
  name: string;
  data: string;
  doc: string;
}

/** Every live event of ServerEvents */
export function serverEvents(source = readFileSync(API_TS, 'utf8')): EventDoc[] {
  return members(interfaceBody(source, 'ServerEvents')).map((m) => ({ name: m.name, data: typeText(m.type), doc: m.doc }));
}

export interface RegisteredRoute {
  method: string;
  path: string;
  /** The file under apps/server/src/routes */
  file: string;
  /** The `//` comment right above the registration */
  comment: string;
}

/** The routes the server registers (app.get('/api/…'), app.post<…>(…)), read from apps/server/src/routes/*.ts */
export function registeredRoutes(dir = ROUTES_DIR): RegisteredRoute[] {
  const out: RegisteredRoute[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts')).sort()) {
    const text = readFileSync(resolve(dir, file), 'utf8');
    const re = /app\.(get|post|put|patch|delete)\s*(?:<[\s\S]*?>)?\(\s*'(\/[^']*)'/g;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const before = text.slice(0, m.index).split('\n').slice(0, -1);
      const comment: string[] = [];
      while (before.length && /^\s*\/\//.test(before.at(-1)!)) comment.unshift(before.pop()!.replace(/^\s*\/\/\s?/, ''));
      out.push({ method: m[1]!.toUpperCase(), path: m[2]!, file, comment: oneLine(comment.join(' ')) });
    }
  }
  return out;
}

/** A table cell: one line, backslashes and pipes escaped */
const cell = (text: string) => oneLine(text).replace(/\\/g, '\\\\').replace(/\|/g, '\\|') || '—';
/** Inside a code span a backslash stays as it is: only the pipes, which would end the cell */
const code = (text: string) => (text ? `\`${text.replace(/\|/g, '\\|')}\`` : '—');

function renderApi(): Record<string, string> {
  const routes = apiRoutes();
  const sections = [...new Set(routes.map((r) => r.section))];
  const json = sections.map((section) => [
    `### ${section || 'Other'}`,
    '',
    '| Route | Query | Body | Reply | Notes |',
    '|---|---|---|---|---|',
    ...routes.filter((r) => r.section === section)
      .map((r) => `| \`${r.method} ${r.path}\` | ${code(r.query)} | ${code(r.body)} | ${code(r.reply)} | ${cell(r.notes)} |`),
  ].join('\n')).join('\n\n');

  const known = new Set(routes.map((r) => `${r.method} ${r.path}`));
  const others = registeredRoutes().filter((r) => !known.has(`${r.method} ${r.path}`));
  const other = [
    '| Route | File | Notes |',
    '|---|---|---|',
    ...others.map((r) => `| \`${r.method} ${r.path}\` | [\`routes/${r.file}\`](../apps/server/src/routes/${r.file}) | ${cell(r.comment)} |`),
  ].join('\n');

  const events = [
    '| Event | Data | When |',
    '|---|---|---|',
    ...serverEvents().map((e) => `| \`${e.name}\` | ${code(e.data)} | ${cell(e.doc)} |`),
  ].join('\n');
  return { 'api-routes': json, 'api-other-routes': other, 'api-events': events };
}

// ---- the database ----------------------------------------------------------------------------------------------

export interface ColumnDoc {
  name: string;
  /** "TEXT, not null, default 0, primary key, → jobs.id (on delete cascade)" */
  type: string;
}

export interface TableDoc {
  name: string;
  columns: ColumnDoc[];
  /** "jobs_dedup (dedup_key)" */
  indexes: string[];
}

/** Every table of a new database brought to the current schema, in the order they were created */
export function schemaTables(): TableDoc[] {
  const db = new DatabaseSync(':memory:');
  try {
    migrate(db, () => {});
    const tables = db.prepare(`SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid`)
      .all() as { name: string }[];
    return tables.map(({ name }) => {
      const cols = db.prepare(`PRAGMA table_info("${name}")`).all() as {
        name: string; type: string; notnull: number; dflt_value: string | null; pk: number;
      }[];
      const fks = db.prepare(`PRAGMA foreign_key_list("${name}")`).all() as { from: string; table: string; to: string; on_delete: string }[];
      const keyParts = cols.filter((c) => c.pk > 0).length;
      const columns = cols.map((c) => {
        const parts = [c.type || 'ANY'];
        if (c.pk > 0) parts.push(keyParts > 1 ? 'part of the primary key' : 'primary key');
        else if (c.notnull) parts.push('not null');
        if (c.dflt_value !== null) parts.push(`default ${c.dflt_value}`);
        for (const fk of fks.filter((f) => f.from === c.name)) {
          parts.push(`→ ${fk.table}.${fk.to}${fk.on_delete !== 'NO ACTION' ? ` (on delete ${fk.on_delete.toLowerCase()})` : ''}`);
        }
        return { name: c.name, type: parts.join(', ') };
      });
      const indexes = (db.prepare(`PRAGMA index_list("${name}")`).all() as { name: string; unique: number; origin: string }[])
        .filter((ix) => ix.origin === 'c')
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((ix) => {
          const on = (db.prepare(`PRAGMA index_info("${ix.name}")`).all() as { name: string }[]).map((c) => c.name).join(', ');
          return `\`${ix.name}\` (${on})${ix.unique ? ', unique' : ''}`;
        });
      return { name, columns, indexes };
    });
  } finally {
    db.close();
  }
}

/** What is written by hand inside the schema part: each table's paragraph and each column's meaning */
interface HandWritten {
  about: Map<string, string>;
  meaning: Map<string, string>;
}

/** The hand-written parts of the schema section as the page has them now */
export function handWritten(section: string): HandWritten {
  const about = new Map<string, string>();
  const meaning = new Map<string, string>();
  for (const block of section.split(/^### /m).slice(1)) {
    const table = /^`([^`]+)`/.exec(block)?.[1];
    if (!table) continue;
    const lines = block.split('\n').slice(1);
    const header = lines.findIndex((l) => l.startsWith('| Column'));
    about.set(table, lines.slice(0, header < 0 ? lines.length : header).join('\n').trim());
    for (const line of lines.slice(header + 2)) {
      if (!line.startsWith('|')) break;
      // | `name` | type | meaning |  (a meaning may hold escaped pipes)
      const m = /^\| `([^`]+)` \| (?:[^|\\]|\\.)* \| (.*) \|$/.exec(line);
      if (m) meaning.set(`${table}.${m[1]}`, m[2]!.trim());
    }
  }
  return { about, meaning };
}

function renderSchema(current: string): Record<string, string> {
  const hand = handWritten(section(current, 'schema') ?? '');
  const tables = schemaTables().map((t) => [
    `### \`${t.name}\``,
    '',
    ...(hand.about.get(t.name) ? [hand.about.get(t.name)!, ''] : []),
    '| Column | Type | Meaning |',
    '|---|---|---|',
    ...t.columns.map((c) => `| \`${c.name}\` | ${cell(c.type)} | ${hand.meaning.get(`${t.name}.${c.name}`) || TODO} |`),
    ...(t.indexes.length ? ['', `Indexes: ${t.indexes.join('; ')}.`] : []),
  ].join('\n')).join('\n\n');

  const migrations = [
    '| Step | What it does |',
    '|---|---|',
    ...MIGRATIONS.map((m) => `| ${m.version} | ${cell(m.name)} |`),
  ].join('\n');
  return { schema: tables, migrations };
}

// ---- the pages -------------------------------------------------------------------------------------------------

const markers = (name: string) => ({
  start: new RegExp(`<!-- generated:${name}\\b[^>]*-->\\n`),
  end: `<!-- end generated:${name} -->`,
});

/** The text of a page's generated part, or undefined when the page has no such part */
export function section(page: string, name: string): string | undefined {
  const { start, end } = markers(name);
  const s = start.exec(page);
  const e = page.indexOf(end);
  return s && e > s.index ? page.slice(s.index + s[0].length, e) : undefined;
}

/** The page with each of its generated parts replaced */
export function fill(page: string, parts: Record<string, string>, path: string): string {
  let out = page;
  for (const [name, text] of Object.entries(parts)) {
    const { start, end } = markers(name);
    const s = start.exec(out);
    const e = out.indexOf(end);
    if (!s || e < s.index) throw new Error(`${relative(ROOT, path)} has no <!-- generated:${name} --> … ${end} markers`);
    out = `${out.slice(0, s.index + s[0].length)}\n${text}\n\n${out.slice(e)}`;
  }
  return out;
}

/** Each generated page as this script would write it from the code and the page as it is now */
export function renderPages(): { path: string; now: string; text: string }[] {
  const api = readFileSync(API_MD, 'utf8');
  const model = readFileSync(DATA_MODEL_MD, 'utf8');
  return [
    { path: API_MD, now: api, text: fill(api, renderApi(), API_MD) },
    { path: DATA_MODEL_MD, now: model, text: fill(model, renderSchema(model), DATA_MODEL_MD) },
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const page of renderPages()) {
    const name = relative(ROOT, page.path);
    if (page.text === page.now) {
      console.log(`${name}: up to date`);
      continue;
    }
    writeFileSync(page.path, page.text);
    console.log(`${name}: updated`);
  }
  const todo = [...renderPages()[1]!.text.matchAll(new RegExp(`^\\| \`([^\`]+)\` \\|.*\\| ${TODO} \\|$`, 'gm'))].map((m) => m[1]);
  if (todo.length) console.log(`Columns without a meaning in docs/data-model.md (write one in place of ${TODO}): ${todo.join(', ')}`);
}
