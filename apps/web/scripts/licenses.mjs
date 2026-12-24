// After a build: licenses.txt in dist/, or in the folder given, with the licence of every library shipped in the web page (the bundle
// drops their comments). Linked from the page footer. The server's libraries keep their own files in
// node_modules, and the map data credits are in the footer too.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

const web = resolve(import.meta.dirname, '..');
const require = createRequire(resolve(web, 'package.json'));
const seen = new Map();

/** A library's package.json, also when its "exports" leave it out (qrcode-generator): found in node_modules then */
function packageJson(name) {
  try {
    return require.resolve(`${name}/package.json`);
  } catch (err) {
    if (err.code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') throw err;
    const found = (require.resolve.paths(name) ?? []).map((dir) => resolve(dir, name, 'package.json')).find(existsSync);
    if (!found) throw err;
    return found;
  }
}

const MIT_TERMS = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

/**
 * A library without a licence file (qrcode-generator) keeps its copyright in the comment at the top of its code,
 * which the bundle drops: that comment, then the MIT terms it points to. One without that either (mitt) names its
 * authors in its package.json
 */
function headerNotice(dir, pkg) {
  const main = [pkg.module, pkg.main].filter(Boolean).map((f) => resolve(dir, f)).find(existsSync);
  if (!main) return '';
  const lines = [];
  for (const line of readFileSync(main, 'utf8').split('\n')) {
    if (!line.startsWith('//')) break;
    const text = line.replace(/^\/\/ ?/, '');
    if (!/^-+$/.test(text)) lines.push(text);
  }
  const header = lines.join('\n').trim();
  const notice = /copyright/i.test(header) ? header : pkg.license === 'MIT' && pkg.authors ? `Copyright (c) ${pkg.authors.join(', ')}` : '';
  if (!notice) return '';
  return pkg.license === 'MIT' ? `${notice}\n\n${MIT_TERMS}` : notice;
}

function add(name) {
  if (seen.has(name)) return;
  const pkgPath = packageJson(name);
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const file = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'license'].map((f) => resolve(dirname(pkgPath), f)).find(existsSync);
  const text = file ? readFileSync(file, 'utf8').trim() : headerNotice(dirname(pkgPath), pkg);
  if (!text) throw new Error(`${name}: no licence text found`);
  seen.set(name, { version: pkg.version, license: pkg.license, text });
  for (const dep of Object.keys(pkg.dependencies ?? {})) add(dep);
}

for (const dep of Object.keys(JSON.parse(readFileSync(resolve(web, 'package.json'), 'utf8')).dependencies ?? {})) add(dep);

const out = [
  'Job Radar: MIT licence, see LICENSE in the repository.',
  'Libraries included in this web page, with their licences:',
  '',
  ...[...seen].sort(([a], [b]) => a.localeCompare(b)).flatMap(([name, p]) => [
    `${'='.repeat(78)}\n${name} ${p.version} (${p.license})\n${'='.repeat(78)}`, p.text, '',
  ]),
  `${'='.repeat(78)}\nbrave.svg\n${'='.repeat(78)}`,
  'The Brave logo is a trademark of Brave Software, Inc. It is not covered by the MIT licence: it is shown only',
  'next to a company looked up with Brave Search, to say so.',
  '',
];
const file = resolve(process.argv[2] ?? resolve(web, 'dist'), 'licenses.txt');
writeFileSync(file, `${out.join('\n')}\n`);
console.log(`${file}: ${seen.size} libraries`);
