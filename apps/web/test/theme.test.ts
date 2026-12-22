import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { modeOf, readTheme } from '../src/lib/theme.ts';
import { setThemeColors, type ThemeColorMeta } from '../src/lib/themeColor.ts';

// The theme chosen in Impostazioni → Aspetto (lib/theme.ts), and the browser bar's colour in the web UI
// (index.html's two theme-color metas)

describe('the theme chosen on this device', () => {
  const stored = (getItem: () => string | null) =>
    Object.defineProperty(globalThis, 'localStorage', { value: { getItem }, configurable: true, writable: true });
  afterEach(() => Reflect.deleteProperty(globalThis, 'localStorage'));

  it('is light or dark when chosen, else follows the system', () => {
    stored(() => 'light');
    assert.equal(readTheme(), 'light');
    stored(() => 'dark');
    assert.equal(readTheme(), 'dark');
    stored(() => null);
    assert.equal(readTheme(), 'auto');
    stored(() => 'blue');
    assert.equal(readTheme(), 'auto');
  });

  it('follows the system when the browser keeps nothing', () => {
    stored(() => {
      throw new Error('SecurityError');
    });
    assert.equal(readTheme(), 'auto');
  });
});

describe('the mode ViraUI reads (data-mode)', () => {
  it('is the chosen theme, and the system\'s while automatic: never «auto», which ViraUI ignores', () => {
    assert.equal(modeOf('dark', false), 'dark');
    assert.equal(modeOf('light', true), 'light');
    assert.deepEqual([modeOf('auto', true), modeOf('auto', false)], ['dark', 'light']);
  });
});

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
