import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setThemeColors, type ThemeColorMeta } from '../../web/src/lib/themeColor.ts';

// The browser bar's colour in the web UI (index.html's two theme-color metas): a pure function, tested here

const metas = (): ThemeColorMeta[] => [
  { content: '#0e2433', dataset: {} },
  { content: '#07111a', dataset: {} },
];

describe('theme colour', () => {
  it('gives both metas the chosen theme header colour', () => {
    const m = metas();
    setThemeColors(m, 'rgb(7, 17, 26)');
    assert.deepEqual(m.map((x) => x.content), ['rgb(7, 17, 26)', 'rgb(7, 17, 26)']);
  });

  it('gives each its own colour back for the automatic theme, after any number of choices', () => {
    const m = metas();
    setThemeColors(m, 'rgb(7, 17, 26)');
    setThemeColors(m, 'rgb(14, 36, 51)');
    setThemeColors(m, undefined);
    assert.deepEqual(m.map((x) => x.content), ['#0e2433', '#07111a']);
  });

  it('leaves them as they are when the theme starts automatic', () => {
    const m = metas();
    setThemeColors(m, undefined);
    assert.deepEqual(m.map((x) => x.content), ['#0e2433', '#07111a']);
  });
});
