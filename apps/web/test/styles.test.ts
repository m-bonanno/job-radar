import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, it } from 'node:test';
import type { Plugin } from 'vite';
import site from '../vite.site.config.ts';

// The rules of the stylesheets that keep the pages alike (#161), read as text in the page's order: one role per colour
// (tokens.css: amber is what needs you, black (white in the dark) what is selected, red only «Sospetto» and errors) and
// one title for the cards of every page; one shape for the counts, the tags and the pills (#167)

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const css = ['app', 'shell', 'jobs', 'profile', 'manage', 'start']
  .map((sheet) => read(`../src/styles/${sheet}.css`)).join('\n');

/** What changes ViraUI's own parts: only from the layer of its overrides, a rule of the app's sheets on them is dropped */
const theme = read('../src/styles/viraui-theme.css');
const overrides = theme.slice(theme.indexOf('@layer viraui.overrides'));

/** The declarations of the first rule with exactly this selector */
function rule(selector: string, sheet = css, indent = ''): string {
  const at = sheet.indexOf(`\n${indent}${selector} {`);
  assert.ok(at >= 0, `no rule for ${selector}`);
  return sheet.slice(at, sheet.indexOf('}', at));
}
const override = (selector: string) => rule(selector, overrides, '  ');

describe('the colours of a score', () => {
  it('are green, the accent and muted: not the warning or the danger colour', () => {
    assert.match(override('.score.high'), /var\(--good\)/);
    assert.match(override('.score.mid'), /var\(--accent\)/);
    assert.match(override('.score:is(.low, .muted)'), /var\(--muted\)/);
  });

  it('keep red for «Sospetto», green for «Affidabile», in the one trust slot (#248)', () => {
    assert.match(read('../src/components/ScoreRing.tsx'), /color=\{trust === 'low' \? 'var\(--bad\)' : 'var\(--good\)'\} className="score-trust"/);
  });
});

describe('the status tags of a card (#248)', () => {
  it('are amber for what needs you and a neutral outline for a posting no longer open: not red, not the selected colour', () => {
    assert.match(read('../src/jobs/JobCard.tsx'), /<Chip variant=\{tone === 'closed' \? 'outline' : 'yellow'\}/);
    assert.match(override('.status-tag.is-urgent'), /var\(--amber\)/);
  });

  it('leave the stars a finger\'s size: smaller only for a mouse, in the list beside the open posting', () => {
    const sizes = overrides.split('\n').filter((line) => /\.star [^}]*height/.test(line));
    assert.deepEqual(sizes, ['  @media (min-width: 60em) and (pointer: fine) { .panes .cards .star { --vui-button-height: 28px; } }']);
  });
});

describe('amber', () => {
  it('marks no work in progress', () => {
    assert.ok(!css.includes('.status-icon.is-busy'), 'the header\'s own colour');
    assert.match(read('../src/styles/base.css'), /\.dot\.busy \{ background: var\(--accent\); \}/);
  });

  it('marks a step still to take and a follow-up due', () => {
    assert.match(rule('.status-icon.is-todo'), /var\(--amber-text\)/);
    assert.match(rule('.due-dot'), /var\(--amber\)/);
  });
});

describe('the small parts every page repeats (#167)', () => {
  it('have one tag shape, ViraUI\'s: the sheets give it no other', () => {
    for (const sheet of [css, overrides]) {
      for (const [, body] of sheet.matchAll(/\n *[^\n{}]*\.(?:status|source)-tag(?:\.[\w-]+)? \{([^}]*)\}/g)) assert.doesNotMatch(body!, /padding|border-radius|font-size/);
    }
  });

  it('keep the layout sizes in tokens', () => {
    assert.doesNotMatch(css, /\b(880|60)px/);
  });

  it('show a lost connection as information, not in an error\'s red, in the status panel\'s words', () => {
    const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    assert.match(app, /<TopNotice tone="news" role="status">\{OFFLINE_TEXT\}\. Se dura/);
  });
});

describe('a card in the list, all of it a way to open the posting (#313)', () => {
  it('leaves its own buttons and stars over that press: ViraUI\'s only from the layer of its overrides', () => {
    assert.match(rule('.card-title-btn::after'), /position: absolute; z-index: 1; inset: 0/);
    assert.match(overrides, /\n  \.cards :is\([^{]*\.card-footer :is\(a, button\)[^{]*\{ position: relative; z-index: 1; \}/);
  });

  it('hides its buttons until the pointer is on it only where there is no finger to look for them', () => {
    assert.match(overrides, /@media \(min-width: 60em\) and \(hover: hover\) and \(not \(any-pointer: coarse\)\) \{[^@]*\.card-footer \{[^}]*opacity: 0;/);
    assert.match(overrides, /\.panes \.card:is\(:hover, :has\(:focus-visible\)\) \.card-footer \{ opacity: 1; \}/);
  });
});

describe('the design tokens', () => {
  it('are each read by a sheet or a component: one nobody reads can be changed and nothing moves', () => {
    const files = (dir: string): string[] => readdirSync(new URL(dir, import.meta.url), { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.(css|tsx?)$/.test(f)).map((f) => read(`${dir}${f}`));
    const readers = [...files('../src/'), ...files('../site/')].join('\n');
    const vira = ['foundation', 'react'].flatMap((p) => files(`../../../node_modules/@viraui/${p}/`)).join('\n');
    const names = new Set([...read('../src/styles/tokens.css').matchAll(/(--[\w-]+):/g)].map((m) => m[1]!));
    const unread = [...names].filter((n) => !new RegExp(`(var\\(\\s*|['"])${n}(?![\\w-])`).test(readers + vira));
    assert.deepEqual(unread, []);
  });
});

describe('a finger on a touch screen (#248)', () => {
  const tokens = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');

  it('gets 44px controls wherever the pointer is coarse, whatever the screen\'s width', () => {
    assert.match(tokens, /@media \(pointer: coarse\) \{\s*:root \{ --control-h: 44px; \}/);
    // No 40px of their own on a phone for what the tokens size
    assert.doesNotMatch(css, /\.quick-filter \{ min-height: 40px/);
  });

  it('sizes ViraUI\'s buttons and pills by the token', () => {
    assert.match(theme, /@media \(pointer: coarse\) \{\s*:root \{ --space-xl: 44px; --space-2xl: 44px; \}/);
  });

  it('sees a panel whole on the narrowest screen, and scrolls inside a long one (#305)', () => {
    assert.match(rule('.popover-body'), /width: min\(340px, calc\(100vw - 72px\)\)/);
    assert.match(rule('.popover-body'), /max-height: calc\(var\(--available-height\) - 64px\); overflow-y: auto/);
    assert.match(rule('.who-name'), /overflow: hidden; text-overflow: ellipsis/);
  });

  it('keeps the pages in a bar at the bottom of a phone\'s screen, with what sits at the bottom above it', () => {
    assert.match(css, /html:not\(\[data-desktop\]\) \{ --bottom-bar: calc\(56px \+ env\(safe-area-inset-bottom, 0px\)\); \}/);
    assert.match(read('../src/styles/viraui-theme.css'), /html:not\(\[data-desktop\]\) \.nav \{\s*position: fixed;/);
    assert.match(css, /html:not\(\[data-desktop\]\) \.toast \{ bottom: calc\(var\(--s3\) \+ var\(--bottom-bar\)\); \}/);
    assert.match(read('../src/styles/viraui-theme.css'), /\.savebar \{\s*position: sticky; z-index: 3; bottom: calc\(var\(--s3\) \+ var\(--bottom-bar\)\);/);
    assert.ok(css.includes('.app { padding: 0 var(--s4) calc(80px + var(--bottom-bar)); }'), 'the page ends above the bar');
  });
});

describe('the desktop app\'s window (#163)', () => {
  it('scrolls only the box under the header, which holds what is placed in it, so the header reaches the edge', () => {
    assert.match(rule('html[data-desktop]:has(#root > .scroller)'), /overflow: hidden/);
    assert.match(rule('html[data-desktop] .scroller'), /overflow: hidden auto/);
    assert.match(rule('html[data-desktop] .scroller'), /position: relative/);
    assert.match(rule('html[data-desktop] .scroller'), /scrollbar-gutter: stable/);
  });

  it('pins the index of Impostazioni under what is pinned over the page, nothing in the window', () => {
    assert.match(rule(':root'), /--pinned: calc\(var\(--header-h\) \+ 1px\)/);
    assert.match(rule('html[data-desktop]'), /--pinned: 0px/);
    assert.match(css, /\n {2}\.manage-index \{\s+position: sticky; top: calc\(var\(--pinned\) \+ var\(--s4\)\)/);
  });
});

describe('ViraUI beside the app\'s CSS (#289)', () => {

  it('finds the order of the layers set before its own CSS: the app over its reset, under its components, the theme last', () => {
    const first = read('../src/main.tsx').match(/^import .*$/m)?.[0];
    assert.equal(first, "import './styles/index.css';", 'the first @layer statement of the page decides');
    const index = read('../src/styles/index.css');
    assert.match(index, /@layer viraui\.preflight, viraui\.app, viraui\.components, viraui\.overrides, themes;/);
    const sheets = readdirSync(new URL('../src/styles/', import.meta.url)).filter((file) => file.endsWith('.css') && !['index.css', 'viraui-theme.css'].includes(file));
    for (const file of sheets) assert.ok(index.includes(`@import './${file}' layer(viraui.app);`), file);
  });

  it('is said by each page of the site before its stylesheets, split in files that load in any order', () => {
    const plugin = (site.plugins as Plugin[]).find((p) => p.name === 'layer-order');
    assert.deepEqual((plugin?.transformIndexHtml as () => unknown)(), [{
      tag: 'style', injectTo: 'head-prepend', children: '@layer viraui.preflight, viraui.app, viraui.components, viraui.overrides, themes;',
    }]);
  });

  it('changes shape by the size of the letters, like ViraUI\'s own: no width or height in pixels (#322)', () => {
    const styles = new URL('../src/styles/', import.meta.url);
    const sheets = readdirSync(styles, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.css'));
    assert.ok(sheets.some((file) => file.startsWith('themes')), 'the themes too');
    for (const file of sheets) assert.doesNotMatch(readFileSync(new URL(file, styles), 'utf8'), /@media[^{]*\((?:min|max)-(?:width|height): [\d.]+px\)/, file);
  });

  it('gets its colours from tokens.css: none written twice', () => {
    const rules = read('../src/styles/viraui-theme.css').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(rules, /#[0-9a-f]{3,8}\b|rgb\(|light-dark\(/i);
  });
});
