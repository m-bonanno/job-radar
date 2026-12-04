import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { bucket, filterMatches, listedWhole } from '../src/lib/matches.ts';
import type { UserState } from '../src/api.ts';
import { filters, match } from './fixtures.ts';

// A posting that is no longer open: «Segna come scaduto», the archive's «Scaduti» (#128)
register('./tsx-loader.ts', import.meta.url);

async function actions(props: object) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { CardActions } = await import('../src/jobs/CardActions.tsx');
  const html = renderToStaticMarkup(createElement(CardActions, { onChange: () => undefined, onVisit: () => undefined, ...props } as never));
  return load(html)('button').map((_, b) => load(b).text().trim()).get();
}

describe('a posting marked as expired', () => {
  it('leaves «Da vedere» and «Salvati» for the archive\'s «Scaduti», however recent', () => {
    const m = match({ jobId: 'closed', userState: 'expired' });
    assert.equal(bucket(m), 'expired');
    assert.equal(listedWhole(m), false);
    assert.deepEqual(filterMatches([m], filters()).list, []);
    assert.deepEqual(filterMatches([m], filters({ bucket: 'saved' })).list, []);
    assert.deepEqual(filterMatches([m], filters({ bucket: 'expired' })).list.map((x) => x.jobId), ['closed']);
  });

  it('is offered on a card once the posting was opened from it, for a new or saved one, never an application', async () => {
    const expire = (labels: string[]) => labels.some((l) => l.startsWith('Segna come scaduto'));
    assert.ok(!expire(await actions({ m: match({ userState: 'new' }), visited: false })));
    assert.ok(expire(await actions({ m: match({ userState: 'new' }), visited: true })));
    assert.ok(expire(await actions({ m: match({ userState: 'saved' }), visited: true })));
    assert.ok(!expire(await actions({ m: match({ userState: 'applied' }), visited: true })));
    assert.ok(!expire(await actions({ m: match({ userState: 'hidden' }), visited: true })));
    // Already expired: it can be put back
    assert.deepEqual(await actions({ m: match({ userState: 'expired' }), visited: true }), ['Ripristina']);
  });

  it('is always offered in Dettagli for a new or saved posting; an expired one is not sent to the channel again', async () => {
    const buttons = async (userState: UserState) => {
      const { createElement } = await import('react');
      const { renderToStaticMarkup } = await import('react-dom/server');
      const { CardDetails } = await import('../src/jobs/CardDetails.tsx');
      const profile = { name: 'Alex Prova', tracks: [], notify: { telegram: false, minScore: 60 } };
      const html = renderToStaticMarkup(createElement(CardDetails, {
        id: 'd', m: match({ userState, status: 'scored', score: 80 }), profile, onChange: () => undefined,
      } as never));
      return load(html)('button').map((_, b) => load(b).text().trim()).get();
    };
    assert.ok((await buttons('new')).includes('Segna come scaduto'));
    assert.ok((await buttons('saved')).includes('Segna come scaduto'));
    assert.ok(!(await buttons('applied')).includes('Segna come scaduto'));
    assert.ok((await buttons('new')).includes('Invia sul canale'));
    const expired = await buttons('expired');
    assert.ok(!expired.includes('Invia sul canale') && !expired.includes('Segna come scaduto'), expired.join(', '));
  });
});
