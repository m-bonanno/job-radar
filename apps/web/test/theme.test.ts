import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire, register } from 'node:module';
import { afterEach, describe, it } from 'node:test';
import { load } from 'cheerio';
import { createElement } from 'react';
import { lookNow, modeOf, onLook, readLook, saveLook, THEMES } from '../src/lib/theme.ts';

// The look chosen in Impostazioni → Aspetto (lib/theme.ts), and what each theme must have (styles/themes/)
register('./tsx-loader.ts', import.meta.url);

describe('the look kept on this device', () => {
  const stored = (getItem: (key: string) => string | null) =>
    Object.defineProperty(globalThis, 'localStorage', { value: { getItem }, configurable: true, writable: true });
  const kept = (values: Record<string, string>) => stored((key) => values[key] ?? null);
  afterEach(() => Reflect.deleteProperty(globalThis, 'localStorage'));

  it('is the theme chosen, light or dark or as the system is', () => {
    kept({ 'job-radar:look': 'stazione', 'job-radar:theme': 'dark' });
    assert.deepEqual(readLook(), { theme: 'stazione', mode: 'dark' });
    kept({ 'job-radar:look': 'giornale' });
    assert.deepEqual(readLook(), { theme: 'giornale', mode: 'auto' });
  });

  it('keeps light or dark for who chose it before there were themes', () => {
    kept({ 'job-radar:theme': 'light' });
    assert.deepEqual(readLook(), { theme: 'corallo', mode: 'light' });
  });

  it('is the first theme, as the system is, when nothing usable is kept', () => {
    kept({ 'job-radar:look': 'toString', 'job-radar:theme': 'blue' });
    assert.deepEqual(readLook(), { theme: 'corallo', mode: 'auto' });
    stored(() => {
      throw new Error('SecurityError');
    });
    assert.deepEqual(readLook(), { theme: 'corallo', mode: 'auto' });
  });
});

describe('a choice', () => {
  // The page and the account menu can both be open: each changes only its own part, and shows the other's
  it('changes the theme or the mode alone, and is told to whoever shows it, also when nothing can be kept', () => {
    const root = { dataset: {} as Record<string, string> };
    const stubs = {
      document: { documentElement: root, querySelectorAll: () => [] },
      window: { matchMedia: () => ({ matches: false, addEventListener: () => undefined }), addEventListener: () => undefined },
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
    };
    for (const [name, value] of Object.entries(stubs)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    try {
      let told = 0;
      const stop = onLook(() => told++);
      saveLook({ theme: 'radar' });
      saveLook({ mode: 'dark' });
      assert.deepEqual([root.dataset.theme, root.dataset.mode, told], ['radar', 'dark', 2]);
      assert.deepEqual(lookNow(), { theme: 'radar', mode: 'dark' });
      assert.equal(lookNow(), lookNow(), 'the same object until it changes, or React would draw again without end');
      stop();
      saveLook({ theme: 'corallo', mode: 'auto' });
      assert.equal(told, 2);
    } finally {
      for (const name of Object.keys(stubs)) Reflect.deleteProperty(globalThis, name);
    }
  });
});

describe('the mode ViraUI reads (data-mode)', () => {
  it('is the one chosen, and the system\'s while automatic: never «auto», which ViraUI ignores', () => {
    assert.equal(modeOf('dark', false), 'dark');
    assert.equal(modeOf('light', true), 'light');
    assert.deepEqual([modeOf('auto', true), modeOf('auto', false)], ['dark', 'light']);
  });
});

/** How light a colour is (WCAG's relative luminance), from #rrggbb, oklch(L% C H) or oklab(L% a b) */
function luminance(color: string): number {
  const hex = /^#(..)(..)(..)$/.exec(color);
  const lch = /^oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)$/.exec(color);
  const lab = /^oklab\(([\d.]+)% (-?[\d.]+) (-?[\d.]+)\)$/.exec(color);
  assert.ok(hex ?? lch ?? lab, `not a colour this test reads: ${color}`);
  let rgb: number[];
  if (hex) {
    rgb = hex.slice(1).map((c) => parseInt(c, 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  } else {
    const [light, one, two] = (lch ?? lab)!.slice(1).map(Number) as [number, number, number];
    const [a, b] = lch ? [one * Math.cos((two * Math.PI) / 180), one * Math.sin((two * Math.PI) / 180)] : [one, two];
    const [l, m, s] = [[0.3963377774, 0.2158037573], [-0.1055613458, -0.0638541728], [-0.0894841775, -1.291485548]]
      .map(([x, y]) => (light / 100 + x! * a + y! * b) ** 3) as [number, number, number];
    rgb = [[4.0767416621, -3.3077115913, 0.2309699292], [-1.2684380046, 2.6097574011, -0.3413193965], [-0.0041960863, -0.7034186147, 1.707614701]]
      .map(([x, y, z]) => Math.min(1, Math.max(0, x! * l + y! * m + z! * s)));
  }
  return 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
}

function contrast(one: string, other: string): number {
  const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

describe('the themes', () => {
  it('are offered by name, each beside its sample, the one on the page chosen', async () => {
    const { renderToStaticMarkup } = await import('./markup.ts');
    const { ThemeField } = await import('../src/components/ThemeField.tsx');
    const $ = load(renderToStaticMarkup(createElement(ThemeField)));
    const options = $('[role="radiogroup"] .theme-option').get().map((el) => $(el));
    assert.deepEqual(options.map((o) => o.find('label').text()), Object.values(THEMES));
    assert.deepEqual(options.map((o) => o.find('[data-theme]').attr('data-theme')), Object.keys(THEMES));
    assert.deepEqual(options.map((o) => o.find('[role="radio"]').attr('aria-checked')), ['true', ...Array(7).fill('false')]);
  });

  const styles = new URL('../src/styles/', import.meta.url);
  const read = (path: string) => readFileSync(new URL(path, styles), 'utf8');

  it('have each a sheet, in the page\'s last layer, for that theme alone', () => {
    assert.deepEqual(readdirSync(new URL('themes/', styles)).sort(), Object.keys(THEMES).map((id) => `${id}.css`).sort());
    for (const id of Object.keys(THEMES)) {
      assert.ok(read('index.css').includes(`@import './themes/${id}.css' layer(themes);`), id);
      // Not in the samples of the other themes inside the page, nor on a CV, which is a sheet of paper
      assert.ok(read(`themes/${id}.css`).includes(`@scope ([data-theme='${id}']) to (:scope :is([data-theme], .cv-page)) {`), id);
    }
  });

  it('can be read, light and dark: words at 4.5:1, the edge of a field and the status icon at 3:1', () => {
    const vira = readFileSync(createRequire(import.meta.url).resolve('@viraui/foundation/vira.css'), 'utf8');
    for (const id of Object.keys(THEMES)) {
      const css = read(`themes/${id}.css`);
      const topbar = /\.topbar \{([^}]*)\}/.exec(css.replace(/:scope, \.topbar \{/, ''))?.[1] ?? '';
      /** A token's colour, light and dark, whatever others it goes through */
      const pair = (token: string, from = css): [string, string] => {
        const value = new RegExp(`[ \\t]${token}: ([^;]+);`).exec(from)?.[1];
        assert.ok(value, `${id} has no ${token}`);
        const [light, dark] = (/^light-dark\((.+), (.+)\)$/.exec(value)?.slice(1) ?? [value, value]) as [string, string];
        const end = (part: string, side: 0 | 1): string => {
          const name = /^var\((.+)\)$/.exec(part)?.[1];
          return name ? pair(name === '--bg' ? '--global-background' : name, from)[side] : part;
        };
        return [end(light, 0), end(dark, 1)];
      };
      const check = (front: string, back: string, least: number, what: string) => {
        const ratio = contrast(front, back);
        assert.ok(ratio >= least, `${id}: ${what} at ${ratio.toFixed(2)}:1, not ${least}:1`);
      };
      for (const side of [0, 1] as const) {
        const mode = side ? 'dark' : 'light';
        const of = (token: string) => pair(token)[side];
        // The primary colour is for words too, unless the theme has a darker one for them: then it is a fill, with words on it
        const words = css.includes(' --accent: ') ? '--accent' : '--global-primary';
        for (const back of ['--global-background', '--base-1', ...(words === '--accent' ? ['--accent-soft'] : [])]) {
          for (const front of ['--global-foreground', '--global-muted', words]) check(of(front), of(back), 4.5, `${front} on ${back}, ${mode}`);
        }
        if (words === '--accent') check(of('--on-primary'), of('--global-primary'), 4.5, `--on-primary on --global-primary, ${mode}`);
        check(of('--control-border'), of('--base-1'), 3, `--control-border on --base-1, ${mode}`);
        // The status icon in the header (#336), by the header's own scheme: amber for a step, red for what doesn't work
        const all = [topbar, css, read('tokens.css'), vira].join('\n');
        const inHeader = topbar.includes('color-scheme: dark') ? 1 : side;
        for (const icon of ['--amber-text', '--header-bad']) check(pair(icon, all)[inHeader], pair('--header-bg', all)[side], 3, `${icon} in the header, ${mode}`);
        // A header that is dark on a light page too: its words are always the dark side's
        if (topbar.includes('color-scheme: dark')) {
          check(pair('--global-foreground')[1], of('--header-bg'), 4.5, `the header's words, ${mode}`);
          check(pair('--header-muted', topbar)[1], of('--header-bg'), 4.5, `the header's counts, ${mode}`);
        }
      }
    }
  });
});
