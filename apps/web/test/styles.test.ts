import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, it } from 'node:test';

// The rules of the stylesheets that keep the pages alike (#161), read as text in the page's order: one role per colour
// (tokens.css: amber is what needs you, black (white in the dark) what is selected, red only «Sospetto» and errors) and
// one title for the cards of every page; one shape for the counts, the tags and the pills (#167)

const css = ['app', 'shell', 'jobs', 'profile', 'manage', 'start']
  .map((sheet) => readFileSync(new URL(`../src/styles/${sheet}.css`, import.meta.url), 'utf8')).join('\n');

/** The declarations of the first rule with exactly this selector */
function rule(selector: string): string {
  const at = css.indexOf(`\n${selector} {`);
  assert.ok(at >= 0, `no rule for ${selector}`);
  return css.slice(at, css.indexOf('}', at));
}

describe('the colours of a score', () => {
  it('are green, the accent and muted: not the warning or the danger colour', () => {
    assert.match(rule('.score.high'), /var\(--good\)/);
    assert.match(rule('.score.mid'), /var\(--accent\)/);
    assert.match(rule('.score.low'), /var\(--muted\)/);
  });

  it('keep red for «Sospetto», green for «Affidabile», in the one trust slot (#248)', () => {
    assert.match(rule('.score-trust.low'), /var\(--bad\)/);
    assert.match(rule('.score-trust.high'), /var\(--good\)/);
  });
});

describe('the status tags of a card (#248)', () => {
  it('are amber for what needs you and a neutral outline for a posting no longer open: not red, not the selected colour', () => {
    assert.match(rule('.status-tag.is-attention'), /var\(--amber-soft\)/);
    assert.match(rule('.status-tag.is-urgent'), /var\(--amber\)/);
    assert.doesNotMatch(rule('.status-tag.is-closed'), /--bad|--accent/);
  });

  it('give the stars a finger\'s size on a phone', () => {
    const phone = css.slice(css.indexOf('@media (max-width: 47.5em)'));
    assert.match(phone, /\n {2}\.star \{ width: 44px; height: 44px; \}/);
  });
});

describe('amber', () => {
  it('marks no work in progress', () => {
    assert.doesNotMatch(rule('.tone-busy .activity-dot'), /amber/);
    assert.doesNotMatch(rule('.now.tone-busy .dot'), /amber/);
  });

  it('marks a step still to take and a follow-up due', () => {
    assert.match(rule('.tone-setup .activity-dot'), /var\(--amber\)/);
    assert.match(rule('.due-dot'), /var\(--amber\)/);
  });
});

describe('the title of a card', () => {
  it('is the same in Profilo and Impostazioni (h2) and in Stato (h3)', () => {
    const title = rule('.section h2, .status .section h3');
    assert.match(title, /font-size: var\(--fs-lg\)/);
    assert.match(title, /font-weight: var\(--fw-bold\)/);
    assert.doesNotMatch(rule('.status h3'), /font-size/, 'nothing smaller for Stato');
  });
});

describe('the small parts every page repeats (#167)', () => {
  it('have one count: «Filtri» and the chips alike', () => {
    assert.match(rule('.count'), /border-radius: var\(--radius-pill\)/);
    // One digit is a circle: as wide as tall, its border included
    assert.match(rule('.count'), /line-height: 1\.25rem; min-width: calc\(1\.25rem \+ 2px\)/);
    for (const old of ['.tab .count', '.quick-filter .count', '.badge', '.chip-count']) {
      assert.ok(!css.includes(`\n${old} {`), `a shape of its own for ${old}`);
    }
    const toolbar = readFileSync(new URL('../src/jobs/JobsToolbar.tsx', import.meta.url), 'utf8');
    assert.match(toolbar, /Filtri \{changed > 0 && <span className="count on">/);
  });

  it('have one tag shape, with a tone each', () => {
    const shape = rule('.status-tag, .source-tag, .fact-tag');
    assert.match(shape, /border-radius/);
    for (const tone of ['.status-tag.is-attention', '.status-tag.is-closed']) assert.doesNotMatch(rule(tone), /padding|border-radius|font-size/, tone);
  });

  it('give the toggles one height', () => {
    for (const pill of ['.segmented button', '.reason-chip', '.chip', '.place', '.suggestion']) {
      assert.match(rule(pill), /min-height: var\(--pill-h\)/, pill);
    }
  });

  it('keep the layout sizes in tokens', () => {
    assert.doesNotMatch(css, /\b(880|60)px/);
  });

  it('show a lost connection as information, not in an error\'s red, in the strip\'s words', () => {
    const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    assert.match(app, /<div className="banner info" role="status">\s*<span>\{OFFLINE_TEXT\}\. Se dura/);
  });

  it('give the page titles one size: «Primi passi», a new profile, «Chi sei?» and the questions asked first', () => {
    assert.match(rule('.section .page-title'), /font-size: var\(--fs-xl\)/);
    assert.match(rule('.sign-in-card h2'), /font-size: var\(--fs-xl\)/);
    assert.match(rule('.confirm-dialog h2'), /font-size: var\(--fs-xl\)/);
  });
});

describe('a card in the list, all of it a way to open the posting (#313)', () => {
  it('leaves its own buttons, stars and links over that press: ViraUI\'s only from the layer of its overrides', () => {
    assert.match(rule('.card-title-btn::after'), /position: absolute; z-index: 1; inset: 0/);
    assert.match(css, /\n\.cards :is\([^{]*\.link, \.star[^{]*\{ position: relative; z-index: 1; \}/);
    const theme = readFileSync(new URL('../src/styles/viraui-theme.css', import.meta.url), 'utf8');
    assert.match(theme.slice(theme.indexOf('@layer viraui.overrides')), /\n  \.cards \.card-footer :is\(a, button\) \{ position: relative; z-index: 1; \}/);
  });

  it('hides its buttons until the pointer is on it only where there is no finger to look for them', () => {
    assert.match(css, /@media \(hover: hover\) and \(not \(any-pointer: coarse\)\) \{[^@]*\.card-footer \{[^}]*opacity: 0;/);
    assert.match(css, /\.panes \.card:is\(:hover, :has\(:focus-visible\)\) \.card-footer \{ opacity: 1; \}/);
  });
});

describe('a finger on a touch screen (#248)', () => {
  const tokens = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');

  it('gets 44px controls and pills wherever the pointer is coarse, whatever the screen\'s width', () => {
    assert.match(tokens, /@media \(pointer: coarse\) \{\s*:root \{ --control-h: 44px; --pill-h: 44px; \}/);
    // No 40px of their own on a phone for what the tokens size
    assert.doesNotMatch(css, /\.quick-filter \{ min-height: 40px/);
  });

  const theme = readFileSync(new URL('../src/styles/viraui-theme.css', import.meta.url), 'utf8');

  it('sizes ViraUI\'s buttons by the token', () => {
    assert.match(theme, /@media \(pointer: coarse\) \{\s*:root \{ --space-xl: 44px; --space-2xl: 44px; \}/);
  });

  it('sees a panel whole on the narrowest screen, and scrolls inside a long one (#305)', () => {
    assert.match(rule('.popover-body'), /width: min\(300px, calc\(100vw - 72px\)\)/);
    assert.match(rule('.popover-body'), /max-height: calc\(var\(--available-height\) - 64px\); overflow-y: auto/);
    assert.match(rule('.who-name'), /overflow: hidden; text-overflow: ellipsis/);
  });

  it('gives the small text links a finger\'s height on a phone', () => {
    const links = css.match(/:is\(([^)]*)\) > button\.link \{\s*min-height: 44px;/);
    assert.ok(links, 'no rule for the links');
    for (const where of ['.home-point', '.area', '.key-line', '.fs-head', '.stack']) assert.ok(links[1]!.includes(where), where);
  });

  it('keeps the pages in a bar at the bottom of a phone\'s screen, with what sits at the bottom above it', () => {
    assert.match(css, /html:not\(\[data-desktop\]\) \{ --bottom-bar: calc\(56px \+ env\(safe-area-inset-bottom, 0px\)\); \}/);
    assert.match(css, /html:not\(\[data-desktop\]\) \.nav \{\s*position: fixed;/);
    for (const part of ['.toast', '.savebar', '.tip-bubble']) {
      assert.match(css, new RegExp(`html:not\\(\\[data-desktop\\]\\) \\${part} \\{ bottom: calc\\(var\\(--s\\d\\) \\+ var\\(--bottom-bar\\)\\); \\}`), part);
    }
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
    assert.match(rule(':root'), /--pinned: calc\(var\(--header-h\) \+ var\(--strip-h\) \+ 1px\)/);
    assert.match(rule('html[data-desktop]'), /--pinned: 0px/);
    assert.match(rule('.manage-index'), /top: calc\(var\(--pinned\) \+ var\(--s4\)\)/);
    assert.equal(css.match(/var\(--header-h\) \+ var\(--strip-h\)/g)?.length, 1, 'the header\'s height counted once, in --pinned');
  });

  it('gives the strip under the title bar a surface of its own', () => {
    assert.match(rule('html[data-desktop] .activity'), /background:/);
  });
});

describe('ViraUI beside the app\'s CSS (#289)', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

  it('finds the order of the layers set before its own CSS: the app over its reset, under its components, the theme last', () => {
    const first = read('../src/main.tsx').match(/^import .*$/m)?.[0];
    assert.equal(first, "import './styles/index.css';", 'the first @layer statement of the page decides');
    const index = read('../src/styles/index.css');
    assert.match(index, /@layer viraui\.preflight, viraui\.app, viraui\.components, viraui\.overrides, themes;/);
    const sheets = readdirSync(new URL('../src/styles/', import.meta.url)).filter((file) => file.endsWith('.css') && !['index.css', 'viraui-theme.css'].includes(file));
    for (const file of sheets) assert.ok(index.includes(`@import './${file}' layer(viraui.app);`), file);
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
