import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import qrcode from 'qrcode-generator';
import { qrShape } from '../src/lib/qr.ts';

// The QR code of the one-time Telegram link (#159): lib/qr.ts, components/QrCode.tsx, profile/TelegramLink.tsx.
// An invented link only.
register('./tsx-loader.ts', import.meta.url);

const LINK = 'https://t.me/radar_prova_bot?start=AbCdEf0123456789xyz';

/** The dark modules a path draws: each «M x y h n v1 h-n z» is a run of n modules in row y from x */
function drawn(path: string): Set<string> {
  const cells = new Set<string>();
  for (const [, x, y, n] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)) {
    for (let i = 0; i < Number(n); i++) cells.add(`${Number(x) + i},${y}`);
  }
  return cells;
}

describe('the QR code of the Telegram link', () => {
  it('draws exactly the dark modules of the code, and nothing else', () => {
    const { size, path } = qrShape(LINK);
    const qr = qrcode(0, 'M');
    qr.addData(LINK);
    qr.make();
    assert.equal(size, qr.getModuleCount());
    const cells = drawn(path);
    assert.equal(path.replace(/M\d+ \d+h(\d+)v1h-\1z/g, ''), '', 'only runs in the path');
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) assert.equal(cells.has(`${x},${y}`), qr.isDark(y, x), `module ${x},${y}`);
    }
  });

  it('is the same for the same link, and different for another', () => {
    assert.deepEqual(qrShape(LINK), qrShape(LINK));
    assert.notEqual(qrShape(LINK).path, qrShape(`${LINK}0`).path);
  });

  it('shows the code with the link\'s button, «Copia il link» and how long the link lasts', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { TelegramLink } = await import('../src/profile/TelegramLink.tsx');
    const render = (light?: boolean) => load(renderToStaticMarkup(createElement(TelegramLink, { url: LINK, after: 'qui compare «Collegato».', light })));
    const $ = render();
    const svg = $('svg.qr');
    assert.equal(svg.attr('role'), 'img');
    assert.ok(svg.attr('aria-label'));
    assert.equal(svg.find('rect').attr('fill'), '#fff', 'white around it in the dark theme too');
    assert.equal($('a[data-variant=primary]').attr('href'), LINK);
    assert.equal(render(true)('a[data-variant=secondary]').attr('href'), LINK, 'not the strong one where the step is done (#315)');
    assert.ok($('button').map((_, b) => $(b).text()).get().some((t) => t.includes('Copia il link')));
    assert.match($.text(), /fotocamera/);
    assert.match($.text(), /vale un'ora e si usa una volta\. Appena premi «Avvia», qui compare «Collegato»\./);
    assert.doesNotMatch($.text(), /apri Job Radar dal telefono/);
  });
});
