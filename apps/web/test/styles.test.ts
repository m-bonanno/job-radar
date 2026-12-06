import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

// The rules of the stylesheet that keep the pages alike (#161), read from app.css as text: one role per colour
// (tokens.css: amber is what needs you, petrol the brand and what is selected, red only «Sospetto» and errors) and
// one title for the cards of every page; one shape for the counts, the tags and the pills (#167)

const css = readFileSync(new URL('../src/styles/app.css', import.meta.url), 'utf8');

/** The declarations of the first rule with exactly this selector */
function rule(selector: string): string {
  const at = css.indexOf(`\n${selector} {`);
  assert.ok(at >= 0, `no rule for ${selector}`);
  return css.slice(at, css.indexOf('}', at));
}

describe('the colours of a score', () => {
  it('are green, petrol and muted: not the warning or the danger colour', () => {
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
  it('are amber for what needs you and a neutral outline for a posting no longer open: not red, not the selected petrol', () => {
    assert.match(rule('.status-tag.is-attention'), /var\(--amber-soft\)/);
    assert.match(rule('.status-tag.is-urgent'), /var\(--amber\)/);
    assert.doesNotMatch(rule('.status-tag.is-closed'), /--bad|--accent/);
  });

  it('give «Apri annuncio» the same soft petrol everywhere, and the stars a finger\'s size on a phone', () => {
    assert.match(rule('.card-actions .btn.open'), /var\(--accent-soft\)/);
    const phone = css.slice(css.indexOf('@media (max-width: 760px)'));
    assert.match(phone, /\n {2}\.star \{ width: 44px; height: 44px; \}/);
  });
});

describe('amber', () => {
  it('marks neither the tab being read nor work in progress', () => {
    assert.doesNotMatch(rule('.nav-item[aria-current]'), /amber/);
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
  it('have one count: the tabs, the quick filters, «Filtri» and the chips alike', () => {
    assert.match(rule('.count'), /border-radius: var\(--radius-pill\)/);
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
    for (const pill of ['.quick-filter', '.segmented button', '.reason-chip', '.chip', '.place', '.suggestion']) {
      assert.match(rule(pill), /min-height: var\(--pill-h\)/, pill);
    }
  });

  it('keep the layout sizes in tokens', () => {
    assert.doesNotMatch(css, /\b(880|60)px/);
  });

  it('show a lost connection as information, not in an error\'s red', () => {
    const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    assert.match(app, /<div className="banner info" role="status">\s*<span>Connessione con Job Radar persa/);
  });
});

describe('the desktop app\'s window (#163)', () => {
  it('scrolls only the box under the header, which holds what is placed in it, so the header reaches the edge', () => {
    assert.match(rule('html[data-desktop]:has(#root > .scroller)'), /overflow: hidden/);
    assert.match(rule('html[data-desktop] .scroller'), /overflow: hidden auto/);
    assert.match(rule('html[data-desktop] .scroller'), /position: relative/);
    assert.match(rule('html[data-desktop] .scroller'), /scrollbar-gutter: stable/);
  });

  it('pins the sections\' index under what is pinned over the page, nothing in the window', () => {
    assert.match(rule(':root'), /--pinned: calc\(var\(--header-h\) \+ var\(--strip-h\) \+ 1px\)/);
    assert.match(rule('html[data-desktop]'), /--pinned: 0px/);
    assert.match(rule('.section-index'), /top: calc\(var\(--pinned\) \+ var\(--s4\)\)/);
    assert.equal(css.match(/var\(--header-h\) \+ var\(--strip-h\)/g)?.length, 1, 'the header\'s height counted once, in --pinned');
  });

  it('gives the strip under the title bar a surface of its own', () => {
    assert.match(rule('html[data-desktop] .activity'), /background:/);
  });
});
