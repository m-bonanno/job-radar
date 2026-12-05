import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

// The rules of the stylesheet that keep the pages alike (#161), read from app.css as text: one role per colour
// (tokens.css: amber is what needs you, petrol the brand and what is selected, red only «Sospetto» and errors) and
// one title for the cards of every page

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

  it('keep red for «Sospetto»', () => {
    assert.match(rule('.score-trust'), /var\(--bad\)/);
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
    assert.match(rule('.tab .count.due'), /var\(--amber\)/);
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
