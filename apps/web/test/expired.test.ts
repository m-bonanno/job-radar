import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { bucket, filterMatches, listedWhole } from '../src/lib/matches.ts';
import type { UserState } from '../src/api.ts';
import { filters, match } from './fixtures.ts';

// A posting that is no longer open: «Segna come scaduto», the archive's «Scaduti» (#128)
register('./tsx-loader.ts', import.meta.url);

/** The buttons on a card and on the line over them once the posting was opened (`visited`) */
async function actions(props: { m: ReturnType<typeof match>; visited: boolean }) {
  const { createElement, Fragment } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { CardActions, FollowUp } = await import('../src/jobs/CardActions.tsx');
  const all = { onChange: () => undefined, onVisit: () => undefined, gone: false, ...props } as never;
  const html = renderToStaticMarkup(createElement(Fragment, null, createElement(FollowUp, all), createElement(CardActions, all)));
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
    const expire = (labels: string[]) => labels.some((l) => /segna come scaduto/i.test(l));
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

describe('whether the source still lists a posting (#240)', async () => {
  const { openCheckTag } = await import('../src/lib/expiry.ts');
  const now = new Date(2026, 11, 10, 12).getTime();
  const ago = (min: number) => new Date(now - min * 60_000).toISOString();

  it('says when the source last listed it, or since when it no longer finds it', () => {
    assert.deepEqual(openCheckTag(match({ openCheck: { source: 'adzuna', listedAt: ago(120), missingSince: null } }), now),
      { gone: false, text: 'controllato 2 h fa', title: 'Adzuna lo mostrava ancora 2 h fa' });
    const gone = openCheckTag(match({ openCheck: { source: 'adzuna', listedAt: ago(3000), missingSince: new Date(2026, 11, 8, 9).toISOString() } }), now);
    assert.equal(gone?.gone, true);
    assert.equal(gone?.text, 'Forse scaduto');
    assert.match(gone?.title ?? '', /^Adzuna non lo trova più dall'8 dicembre: forse è scaduto\. .*«Segna come scaduto»/);
  });

  it('says nothing when never asked, or in «Scaduti» (its own tag says why)', () => {
    assert.equal(openCheckTag(match({}), now), null);
    assert.equal(openCheckTag(match({ userState: 'expired', openCheck: { source: 'adzuna', listedAt: null, missingSince: ago(60) } }), now), null);
  });

  it('says «Forse scaduto» under the title of a card whose source no longer finds it, and what to do over its buttons', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { JobCard } = await import('../src/jobs/JobCard.tsx');
    const card = (m: ReturnType<typeof match>, startOpen = false) => load(renderToStaticMarkup(createElement(JobCard, {
      m, profile: {
        id: 'p', name: 'Alex', tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segreteria'] }],
        location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 20, allowedPlaces: [], allowRemote: false },
        hours: [], shiftsOk: false, exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [],
        notify: { telegram: false, minScore: 75, brief: true, followUpDays: 7 },
      } as never, onChange: async () => {}, now, startOpen,
    })));
    const gone = card(match({ userState: 'saved', openCheck: { source: 'adzuna', listedAt: null, missingSince: ago(600) } }));
    assert.equal(gone('.card-status .status-tag').text(), 'Forse scaduto');
    assert.ok(gone('.status-tag').hasClass('is-closed'));
    assert.match(gone('.card-followup').text(), /^Forse non è più aperto: aprilo per controllare/);
    assert.ok(gone('.card-followup button').map((_, b) => gone(b).text().trim()).get().some((t) => /Segna come scaduto/.test(t)));
    // Not a second time in «Dettagli» while the line offers it
    const open = card(match({ userState: 'saved', openCheck: { source: 'adzuna', listedAt: null, missingSince: ago(600) } }), true);
    assert.equal(open('.card-details button').filter((_, b) => /Segna come scaduto/.test(open(b).text())).length, 0);
    // Still listed: when, in «Dettagli» (no longer small print on the card)
    const kept = card(match({ userState: 'saved', openCheck: { source: 'adzuna', listedAt: ago(30), missingSince: null } }), true);
    assert.match(kept('.detail-source').text(), /Adzuna lo mostrava ancora 30 min fa/);
    assert.equal(kept('.card-status').length, 0);
    assert.equal(kept('.card-followup').length, 0);
    // «Forse scaduto» doesn't hide the last day to apply: after it on the card, and in «Dettagli» always (#248)
    const both = card(match({ userState: 'saved', applyBy: '2026-12-24', openCheck: { source: 'adzuna', listedAt: null, missingSince: ago(600) } }), true);
    assert.deepEqual(both('.card-status .status-tag').map((_, t) => both(t).text()).get(), ['Forse scaduto', 'Candidati entro il 24 dic']);
    assert.match(both('.job-facts-grid').text(), /Ultimo giorno per candidarti24 dicembre/);
    const applied = card(match({ userState: 'applied', applyBy: '2026-12-10' }), true);
    assert.match(applied('.job-facts-grid').text(), /Ultimo giorno per candidartioggi, 10 dicembre/);
  });

  it('says the last day to apply in «Dettagli», today and past ones too', async () => {
    const { applyByText } = await import('../src/lib/expiry.ts');
    assert.equal(applyByText(match({ applyBy: '2026-12-24' }), now), '24 dicembre');
    assert.equal(applyByText(match({ applyBy: '2026-12-10' }), now), 'oggi, 10 dicembre');
    assert.equal(applyByText(match({ applyBy: '2026-12-01' }), now), '1 dicembre (passato)');
    assert.equal(applyByText(match({}), now), null);
  });
});
