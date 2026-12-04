import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { SUPPORT_LINKS } from '../src/lib/constants.ts';

// «Sostieni Job Radar» in Stato (#58): the same links as the README, SUPPORT.md and .github/FUNDING.yml, opened in the
// browser only when pressed (tsx-loader.ts renders the section)
register('./tsx-loader.ts', import.meta.url);

describe('«Sostieni Job Radar»', () => {
  it('links GitHub Sponsors and Ko-fi in a new tab, without saying where it came from', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { Support } = await import('../src/status/StatusView.tsx');
    const $ = load(renderToStaticMarkup(createElement(Support)));
    assert.equal($('h3').text(), 'Sostieni Job Radar');
    assert.deepEqual($('a').map((_, a) => $(a).attr('href')).get(), SUPPORT_LINKS.map((l) => l.url));
    assert.ok($('a').get().every((a) => $(a).attr('target') === '_blank' && $(a).attr('rel') === 'noreferrer'));
    assert.match($('p').text(), /^Job Radar è gratuito e lo resta\. Se ti è utile, puoi sostenerlo su GitHub Sponsors o su Ko-fi/);
  });

  it('are the accounts the repository names for funding', () => {
    const funding = readFileSync(new URL('../../../.github/FUNDING.yml', import.meta.url), 'utf8');
    const account = (key: string) => new RegExp(`^${key}: (\\S+)$`, 'm').exec(funding)?.[1];
    assert.deepEqual(SUPPORT_LINKS.map((l) => l.url), [
      `https://github.com/sponsors/${account('github')}`, `https://ko-fi.com/${account('ko_fi')}`,
    ]);
  });
});
