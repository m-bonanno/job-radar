// After the build: dist/licenses.txt with the licence of every library shipped in the web page (the bundle
// drops their comments). Linked from the page footer. The server's libraries keep their own files in
// node_modules, and the map data credits are in the footer too.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

const web = resolve(import.meta.dirname, '..');
const require = createRequire(resolve(web, 'package.json'));
const seen = new Map();

function add(name) {
  if (seen.has(name)) return;
  const pkgPath = require.resolve(`${name}/package.json`);
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const file = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'license'].map((f) => resolve(dirname(pkgPath), f)).find(existsSync);
  seen.set(name, { version: pkg.version, license: pkg.license, text: file ? readFileSync(file, 'utf8').trim() : '' });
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
writeFileSync(resolve(web, 'dist/licenses.txt'), `${out.join('\n')}\n`);
console.log(`dist/licenses.txt: ${seen.size} libraries`);
