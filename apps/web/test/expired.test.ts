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

  it('is always offered in Dettagli for a new or saved posting; an expired one is not sent to Telegram again', async () => {
    const buttons = async (userState: UserState, telegram = { token: true, configured: true }) => {
      const { createElement } = await import('react');
      const { renderToStaticMarkup } = await import('react-dom/server');
      const { CardDetails } = await import('../src/jobs/CardDetails.tsx');
      const { TelegramContext } = await import('../src/lib/telegramReach.ts');
      const profile = { name: 'Alex Prova', tracks: [], notify: { telegram: false, minScore: 60 } };
      const html = renderToStaticMarkup(createElement(TelegramContext.Provider, { value: telegram }, createElement(CardDetails, {
        id: 'd', m: match({ userState, status: 'scored', score: 80 }), profile, onChange: () => undefined,
      } as never)));
      return load(html)('button').map((_, b) => load(b).text().trim()).get();
    };
    assert.ok((await buttons('new')).includes('Segna come scaduto'));
    assert.ok((await buttons('saved')).includes('Segna come scaduto'));
    assert.ok(!(await buttons('applied')).includes('Segna come scaduto'));
    assert.ok((await buttons('new')).includes('Manda su Telegram'));
    const expired = await buttons('expired');
    assert.ok(!expired.includes('Manda su Telegram') && !expired.includes('Segna come scaduto'), expired.join(', '));
    // Without a bot, or without a chat for the profile, it could only answer with an error: not shown (#162)
    assert.ok(!(await buttons('new', { token: false, configured: false })).includes('Manda su Telegram'));
    assert.ok(!(await buttons('new', { token: true, configured: false })).includes('Manda su Telegram'));
  });
});

describe('a posting that closed by itself, and the last day to apply', async () => {
  const { deadlineTag, expiredTag, today } = await import('../src/lib/expiry.ts');
  // Noon of 10 December on this device's clock
  const now = new Date(2026, 11, 10, 12).getTime();

  it('reads today on this device as the last day is written', () => {
    assert.equal(today(now), '2026-12-10');
  });

  it('says until when a posting still to decide on takes applications', () => {
    assert.deepEqual(deadlineTag(match({ applyBy: '2026-12-24' }), now),
      { text: 'Candidati entro il 24 dic', title: "L'annuncio accetta candidature fino al 24 dicembre" });
    assert.equal(deadlineTag(match({ applyBy: '2026-12-10', userState: 'saved' }), now)?.text, 'Ultimo giorno per candidarti');
    // Put back by the user after its last day
    assert.deepEqual(deadlineTag(match({ applyBy: '2026-12-01' }), now),
      { text: 'Termine passato: 1 dic', title: "L'annuncio accettava candidature fino all'1 dicembre" });
    // «l'8», «all'11»: the article before uno, otto, undici
    assert.equal(deadlineTag(match({ applyBy: '2027-01-08' }), now)?.text, "Candidati entro l'8 gen");
    assert.equal(deadlineTag(match({ applyBy: '2026-12-11' }), now)?.title, "L'annuncio accetta candidature fino all'11 dicembre");
    // No day stated; already applied for; in «Scaduti», whose own tag says it
    assert.equal(deadlineTag(match({}), now), null);
    assert.equal(deadlineTag(match({ applyBy: '2026-12-24', userState: 'applied' }), now), null);
    assert.equal(deadlineTag(match({ applyBy: '2026-12-01', userState: 'expired' }), now), null);
  });

  it('says in «Scaduti» why a posting is there: closed at its source, its last day past, or marked as such', () => {
    assert.deepEqual(expiredTag(match({ userState: 'expired', closedAt: new Date(2026, 11, 3, 9).toISOString() }), now),
      { text: 'Chiuso il 3 dic', title: 'Il sito che lo pubblicava lo dà per chiuso dal 3 dicembre' });
    assert.equal(expiredTag(match({ userState: 'expired', applyBy: '2026-12-05' }), now)?.text, 'Scaduto il 5 dic');
    assert.deepEqual(expiredTag(match({ userState: 'expired', closedAt: new Date(2026, 11, 8, 9).toISOString() }), now),
      { text: "Chiuso l'8 dic", title: "Il sito che lo pubblicava lo dà per chiuso dall'8 dicembre" });
    assert.deepEqual(expiredTag(match({ userState: 'expired', applyBy: '2026-12-24' }), now), { text: 'Scaduto', title: 'Segnato come scaduto' });
    assert.equal(expiredTag(match({ userState: 'new', closedAt: new Date(2026, 11, 3).toISOString() }), now), null);
  });
});
