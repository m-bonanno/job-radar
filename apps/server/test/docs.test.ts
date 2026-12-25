import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { apiRoutes, DATA_MODEL_MD, members, registeredRoutes, renderPages, ROOT, TODO } from '../../../scripts/docs.ts';

// The documentation stays true to the code: the reference parts of docs/ are what `npm run docs` writes from it
// (scripts/docs.ts), every column has a meaning, and the links between the pages lead somewhere.

describe('generated docs', () => {
  it('docs/api.md and docs/data-model.md match the code (run npm run docs)', () => {
    for (const page of renderPages()) {
      if (page.text === page.now) continue;
      const now = page.now.split('\n');
      const want = page.text.split('\n');
      const line = want.findIndex((l, i) => l !== now[i]);
      assert.fail(`${relative(ROOT, page.path)} doesn't match the code from line ${line + 1}:\n`
        + `  page: ${now[line] ?? '(end)'}\n  code: ${want[line] ?? '(end)'}\nRun npm run docs, then check the page.`);
    }
  });

  it('every column in docs/data-model.md has a meaning', () => {
    const page = renderPages().find((p) => p.path === DATA_MODEL_MD)!;
    const todo = [...page.text.matchAll(new RegExp(`^\\| \`([^\`]+)\` \\|.*\\| ${TODO} \\|$`, 'gm'))].map((m) => m[1]);
    assert.deepEqual(todo, [], `write the meaning of these columns in docs/data-model.md: ${todo.join(', ')}`);
  });

  it('the server registers every route of ApiRoutes', () => {
    const registered = new Set(registeredRoutes().map((r) => `${r.method} ${r.path}`));
    assert.deepEqual(apiRoutes().map((r) => `${r.method} ${r.path}`).filter((k) => !registered.has(k)), []);
  });

  it('each section of the API names the files its routes are in', () => {
    const file = new Map(registeredRoutes().map((r) => [`${r.method} ${r.path}`, r.file]));
    const elsewhere = apiRoutes().filter((r) => !r.section.includes(file.get(`${r.method} ${r.path}`)!));
    assert.deepEqual(elsewhere.map((r) => `${r.method} ${r.path} under «${r.section}»`), []);
  });

  it('reads the members of a type across nested braces, comments and strings', () => {
    const read = members(`
      // First
      /** One */
      'GET /a': { query: { /** Words */ q: string; n?: number }; reply: Pick<X, 'a' | 'b'> };
      // Second
      'POST /b': { body: (x: number) => void; reply: { ok: true } };
    `);
    assert.deepEqual(read.map((m) => [m.name, m.doc, m.section]), [['GET /a', 'One', 'First'], ['POST /b', '', 'Second']]);
    assert.deepEqual(members(read[0]!.type.slice(1, -1)).map((m) => m.name), ['query', 'reply']);
  });
});

// ---- links -----------------------------------------------------------------------------------------------------

/** The Markdown pages people and agents read */
const pages = [
  'README.md', 'CLAUDE.md', 'AGENTS.md', 'CONTRIBUTING.md', 'SECURITY.md', 'apps/server/src/sources/README.md',
  ...readdirSync(resolve(ROOT, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`),
];

/** GitHub's id for a heading: lower case, punctuation dropped, spaces to dashes */
const slug = (heading: string) =>
  heading.replace(/`/g, '').trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');

/** The ids of a page's headings */
function anchors(path: string): Set<string> {
  const text = readFileSync(path, 'utf8').replace(/```[\s\S]*?```/g, '');
  return new Set([...text.matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug(m[1]!)));
}

/** The relative links of a page ([text](target), and its HTML's links and images), outside code */
function links(text: string): string[] {
  const prose = text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  // The README's images open at /raw/main/: on GitHub's page a click on a relative link with ?raw=true ends in an error
  return [...prose.matchAll(/\]\(([^)\s]+)\)|\s(?:href|src|srcset)="([^"]+)"/g)]
    .map((m) => (m[1] ?? m[2])!.replace('https://github.com/m-bonanno/job-radar/raw/main/', '')).filter((t) => !/^[a-z]+:/i.test(t));
}

describe('moving to another computer', () => {
  it('the guide names every line start.sh writes about the computer', () => {
    const script = readFileSync(resolve(ROOT, 'scripts/start.sh'), 'utf8');
    const written = new Set([...script.matchAll(/(?:setting|replace) ([A-Z_]+) "/g)].map((m) => m[1]!));
    written.delete('LLM_API_KEY'); // the AI's key can move with the rest
    const moving = /\*\*Moving to another computer\.\*\*.*?\n\n/s.exec(readFileSync(resolve(ROOT, 'docs/install.md'), 'utf8'))![0];
    assert.deepEqual([...written].filter((name) => !moving.includes(`\`${name}\``)), []);
  });
});

describe('docs links', () => {
  for (const page of pages) {
    it(`${page}: every relative link leads to a file and heading that exist`, () => {
      const path = resolve(ROOT, page);
      const broken: string[] = [];
      for (const target of links(readFileSync(path, 'utf8'))) {
        // GitHub's own pages (../../issues/new…) are outside the repository
        if (target.startsWith('../../issues') || target.startsWith('../../security')) continue;
        const [file, anchor] = target.split('#') as [string, string | undefined];
        const to = file ? resolve(dirname(path), file) : path;
        if (!existsSync(to)) broken.push(target);
        else if (anchor && to.endsWith('.md') && !anchors(to).has(anchor)) broken.push(target);
      }
      assert.deepEqual(broken, []);
    });
  }

  it('the README leads to docs/README.md, which links every page of docs/', () => {
    const docs = readdirSync(resolve(ROOT, 'docs')).filter((f) => f.endsWith('.md') && f !== 'README.md');
    const readme = links(readFileSync(resolve(ROOT, 'README.md'), 'utf8')).map((l) => l.split('#')[0]);
    const index = links(readFileSync(resolve(ROOT, 'docs/README.md'), 'utf8')).map((l) => l.split('#')[0]);
    assert.ok(readme.includes('docs/README.md'));
    assert.deepEqual(docs.filter((f) => !index.includes(f)), [], 'missing from docs/README.md');
  });
});
