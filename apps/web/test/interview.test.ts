import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load, type CheerioAPI } from 'cheerio';
import { fullWhen, interviewAhead, interviewPlace, remindersLeft } from '../../../shared/interview.ts';
import type { Interview, Itinerary, Match, Profile, RouteResult } from '../src/api.ts';
import { canSave, daysAgo, notesToSave, shortWhen, tripAsk } from '../src/lib/interview.ts';
import { applicationTag, cardClock, filterMatches } from '../src/lib/matches.ts';
import { filters, match } from './fixtures.ts';
import { field, group, menu, render, seen } from './render.ts';

// The next interview (#377) in Candidature: its form, its words on the card and in the open posting, what comes after it
// (lib/interview.ts, NextInterview.tsx, ApplicationRow.tsx), and «Preparati al colloquio» (#268, InterviewPanel.tsx)

// A browser somewhere else than Job Radar, whose clock tells the day and time of an interview (ISO 8601's sign is reversed here)
process.env.TZ = 'Pacific/Pago_Pago';
const zone = 'Etc/GMT-1';
register('./tsx-loader.ts', import.meta.url);

const DAY = 86_400_000;
const profile = {
  id: 'p', name: 'Alex', tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segreteria'] }],
  location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 20, allowedPlaces: [], allowRemote: false },
  hours: [], shiftsOk: false, exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [],
  notify: { telegram: false, minScore: 75, brief: true, followUpDays: 7 },
} as unknown as Profile;

const applied = (interview: Partial<Interview> | null, more: Partial<NonNullable<Match['application']>> = {}, m: Partial<Match> = {}) => match({
  userState: 'applied', workAddress: 'Via Roma 1, Rho', workSource: 'posting', ...m,
  application: {
    at: new Date(Date.now() - 20 * DAY).toISOString(), stage: 'interview', notes: '', remindedAt: null, remindAfter: null,
    interview: interview && { at: '', zone, mode: 'place', where: '', waiting: false, ...interview }, ...more,
  },
});
/** Days from now, at ten there */
const at = (days: number) => `${new Date(Date.now() + days * DAY + 60 * 60_000).toISOString().slice(0, 10)}T09:00:00.000Z`;

describe('the day and time of an interview', () => {
  const when = (iso: string) => ({ at: iso, zone });

  it('is said short on a card, counting the days as a calendar does, by Job Radar\'s clock', () => {
    const now = Date.parse('2026-12-08T22:30:00Z');
    assert.equal(shortWhen(when('2026-12-09T09:00:00.000Z'), now), 'domani alle 10:00');
    assert.equal(shortWhen(when('2026-12-15T09:05:00.000Z'), now), 'mar 15 dic alle 10:05');
    assert.equal(fullWhen(when('2026-12-08T23:15:00.000Z'), now), 'domani, mercoledì 9 dicembre, alle 00:15');
    assert.deepEqual([0, 1, 2].map((d) => daysAgo(when(new Date(now - d * DAY).toISOString()), now)), ['oggi', 'ieri', '2 giorni fa']);
    assert.equal(daysAgo(when('2026-12-07T22:45:00.000Z'), now), 'ieri', 'less than a day before');
  });

  it('promises only the reminders still to come', () => {
    const left = (now: string) => remindersLeft(when('2026-12-09T09:00:00.000Z'), Date.parse(now));
    assert.equal(left('2026-12-01T20:00:00Z'), 'la sera prima e 2 ore prima');
    assert.equal(left('2026-12-08T16:59:00Z'), 'la sera prima e 2 ore prima');
    assert.equal(left('2026-12-08T17:00:00Z'), '2 ore prima');
    assert.equal(left('2026-12-09T07:00:00Z'), '');
  });

  it('holds «Preparati al colloquio» back only when what is typed can be saved', () => {
    assert.equal(canSave({ day: '2026-12-09', time: '10:00' }), true);
    // The way or the address alone, or a day whose time they will say: nothing to save yet
    for (const typed of [undefined, { day: '', time: '' }, { day: '2026-12-09', time: '' }, { day: '', time: '10:00' }]) assert.equal(canSave(typed), false);
  });

  it('keeps in the notes being written the interview that went there meanwhile', () => {
    const line = 'Colloquio: martedì 8 dicembre alle 10:00, online.';
    assert.equal(notesToSave(' Chiedere del turno\n', 'Chiedere', `Chiedere\n${line}`), `Chiedere del turno\n${line}`);
    assert.equal(notesToSave('Chiedere del turno', '', line), `Chiedere del turno\n${line}`);
    assert.equal(notesToSave('Chiedere del turno', 'Chiedere', 'Chiedere'), 'Chiedere del turno');
    assert.equal(notesToSave('Mia', 'Prima', 'Scritte altrove'), 'Mia', 'changed on another page: the last one saved stays');
  });

  it('is at the workplace unless said, never at one Job Radar only guessed', () => {
    const m = match({ workAddress: 'Via Roma 1, Rho', workSource: 'posting', location: 'Rho' });
    assert.equal(interviewPlace(m, { where: 'Via Nuova 5' }), 'Via Nuova 5');
    assert.equal(interviewPlace(m, { where: '' }), 'Via Roma 1, Rho');
    assert.equal(interviewPlace({ ...m, workSource: 'branch' }, { where: '' }), 'Rho');
  });

  it('asks the timetable of that day, to be there 10 minutes early', () => {
    const ask = (day: string, time: string) => tripAsk(when(new Date(`${day}T${time}+01:00`).toISOString()));
    assert.deepEqual(ask('2026-12-08', '10:00'), { day: 'weekday-school', start: '09:50', end: '11:00' });
    assert.equal(ask('2026-12-29', '10:00')?.day, 'weekday-holiday', 'schools are closed');
    assert.equal(ask('2027-07-08', '10:00')?.day, 'weekday-holiday');
    assert.equal(ask('2026-12-12', '09:00')?.day, 'saturday');
    assert.equal(ask('2026-12-13', '09:00')?.day, 'sunday');
    assert.equal(ask('2026-12-08', '00:05'), null);
  });
});

describe('where an application stands, with an interview', () => {
  const now = Date.parse('2026-12-08T10:00:00Z');
  const tag = (interview: Partial<Interview> | null, more = {}, m = {}) => applicationTag(applied(interview, more, m), 7, now);

  it('when it is, then how it went, then how long ago it was', () => {
    assert.deepEqual(tag({ at: '2026-12-09T09:00:00.000Z' }), { text: 'Colloquio domani alle 10:00', tone: 'attention' });
    assert.equal(tag({ at: '2026-12-08T09:30:00.000Z' })?.text, 'Colloquio oggi alle 10:30', 'going on');
    assert.deepEqual(tag({ at: '2026-12-08T09:00:00.000Z' }), { text: "Com'è andato il colloquio?", tone: 'attention' });
    const waiting = { at: '2026-12-05T09:00:00.000Z', waiting: true };
    assert.deepEqual(tag(waiting, { remindedAt: 'x', remindAfter: '2026-12-13T09:00:00.000Z' }), { text: 'Colloquio fatto 3 giorni fa', tone: 'closed' });
    assert.deepEqual(tag({ at: '2026-11-30T09:00:00.000Z', waiting: true }, { remindedAt: 'x', remindAfter: '2026-12-08T09:00:00.000Z' }),
      { text: 'Da sollecitare: colloquio fatto 8 giorni fa', tone: 'attention' });
    assert.deepEqual(tag(null), { text: 'Colloquio fissato', tone: 'closed' });
    // The card is drawn again as its time comes and goes
    const m = applied({ at: '2026-12-08T10:30:00.000Z' }, {}, { postedAt: '2020-01-01T00:00:00Z' });
    assert.equal(cardClock(m, now), cardClock(m, now + 60_000));
    assert.notEqual(cardClock(m, now), cardClock(m, now + 2 * 60 * 60_000));
  });

  it('nothing of it once the application moved on, or was put back in its list', () => {
    const dated = { at: '2026-12-09T09:00:00.000Z' };
    assert.equal(tag(dated, { stage: 'no' })?.text, 'Non è andata');
    assert.equal(tag(dated, {}, { userState: 'saved' }), null);
    assert.equal(interviewAhead(applied(dated, { stage: 'reply' }), now), null);
  });

  it('puts the nearest interviews first in Candidature, then what waits for an answer from here, then the rest', () => {
    const sentAt = (days: number) => ({ stage: 'sent' as const, at: new Date(now - days * DAY).toISOString() });
    const list = [
      applied(null, sentAt(1), { jobId: 'sent yesterday' }),
      applied(null, sentAt(9), { jobId: 'to follow up' }),
      applied({ at: '2026-12-11T09:00:00.000Z' }, {}, { jobId: 'friday' }),
      applied({ at: '2026-12-09T09:00:00.000Z' }, {}, { jobId: 'tomorrow' }),
      applied({ at: '2026-12-07T09:00:00.000Z' }, {}, { jobId: 'how it went' }),
    ];
    const order = filterMatches(list, filters({ bucket: 'applied', followUpDays: 7, now })).list.map((m) => m.jobId);
    assert.deepEqual(order.slice(0, 2), ['tomorrow', 'friday']);
    assert.deepEqual(order.slice(2, 4).sort(), ['how it went', 'to follow up']);
    assert.equal(order[4], 'sent yesterday');
  });
});

describe('the interview in the open application', () => {
  const open = (m: Match, p: Partial<Profile> = {}) => render(m, { ...profile, ...p }, { open: true });
  const buttons = ($: CheerioAPI) => $('.posting-body button').map((_, b) => $(b).text()).get();
  const form = ($: CheerioAPI) => group($, 'Quando è il colloquio?');

  it('asks day, time, how and where until it has them; the reminders it promises go where the alerts do', async () => {
    let $ = await open(applied(null));
    assert.equal(form($).length, 1, 'one form: «Preparati al colloquio» sends to it');
    assert.equal(field($, 'Giorno').input.attr('type'), 'date');
    assert.equal(field($, 'Ora').input.attr('type'), 'time');
    assert.match(field($, 'Dove').hint, /se è dove si lavora: Via Roma 1, Rho \(letta nell'annuncio\)\. L'indirizzo si cerca su OpenStreetMap/);
    assert.match(form($).text(), /la sera prima e 2 ore prima\./);
    assert.ok(!buttons($).includes('Togli la data'));
    // The chat may be there with the alerts off
    for (const on of [true, false]) {
      $ = await render(applied(null), { ...profile, notify: { ...profile.notify, telegram: on } }, { open: true, telegram: { token: true, configured: true } });
      assert.equal(form($).text().includes('2 ore prima, anche su Telegram.'), on);
      assert.ok(buttons($).includes('Manda su Telegram'));
    }
    $ = await open(applied(null, {}, { workSource: 'branch' }));
    assert.match(field($, 'Dove').hint, /^L'indirizzo si cerca su OpenStreetMap/, 'a guess is not offered');
  });

  it('changed, starts from its day, hour and place by Job Radar\'s clock; past, from an empty day', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('./markup.ts');
    const { InterviewForm } = await import('../src/jobs/NextInterview.tsx');
    const form = (was: Partial<Interview>) => {
      const m = applied(was);
      return load(renderToStaticMarkup(createElement(InterviewForm, { m, was: m.application!.interview, telegram: false, onChange: () => undefined })));
    };
    const start = (was: Partial<Interview>) => ['Giorno', 'Ora', 'Dove'].map((label) => field(form(was), label).input.attr('value'));
    assert.deepEqual(start({ at: at(3).replace('T09:00', 'T23:30'), where: 'Via Nuova 5' }), [at(4).slice(0, 10), '00:30', 'Via Nuova 5']);
    assert.deepEqual(start({ at: at(-2), where: 'Via Nuova 5' }), ['', '', 'Via Nuova 5']);
    const link = field(form({ at: at(3), mode: 'online' }), 'Link della chiamata, se ce l\'hai già').input;
    assert.deepEqual([link.length, link.attr('maxlength')], [1, undefined], 'a long invitation is never cut without a word');
  });

  it('with a day: when and where, the two calendars\' menu, what to change', async () => {
    const $ = await open(applied({ at: at(3), where: 'Via Nuova 5, Rho' }));
    assert.equal(form($).length, 0);
    const text = seen($, '.posting-body');
    assert.match(text, /Colloquio \S+ \d+ \S+ alle 10:00\. Di persona, Via Nuova 5, Rho\./);
    assert.match(text, /Te lo ricordo la sera prima e 2 ore prima, se Job Radar è acceso\./);
    for (const b of ['Aggiungi al calendario', 'Cambia']) assert.ok(buttons($).includes(b), b);
    assert.ok(!buttons($).includes('Aspetto risposta'));
    assert.match(text, /Cosa portare/);
  });

  it('online or on the phone: no way there, no papers to bring, and the call one tap away', async () => {
    let $ = await open(applied({ at: at(2), mode: 'online', where: 'https://meet.example.com/abc' }));
    const call = $('a').filter((_, a) => $(a).text() === 'Apri la chiamata').first();
    assert.deepEqual([call.attr('href'), call.attr('target'), call.attr('rel')], ['https://meet.example.com/abc', '_blank', 'noreferrer']);
    assert.ok(!seen($, '.posting-body').includes('Cosa portare'));
    $ = await open(applied({ at: at(2), mode: 'online', where: 'https://meet.example.com/abc ID riunione: 12 Passcode: aB1' }));
    assert.match(seen($, '.posting-body'), /Online, ID riunione: 12 Passcode: aB1\./, 'what the call asks for is in sight');
    $ = await open(applied({ at: at(2), mode: 'online', where: 'javascript:alert(1)' }));
    assert.equal($('a').filter((_, a) => $(a).text() === 'Apri la chiamata').length, 0);
    $ = await open(applied({ at: at(2), mode: 'phone' }));
    assert.match(seen($, '.posting-body'), /Al telefono\./);
  });

  it('once past asks how it went; waiting for an answer it says so, and another can be written', async () => {
    let $ = await open(applied({ at: at(-2) }));
    assert.match(seen($, '.posting-body'), /Com'è andato il colloquio di /);
    for (const b of ['Proposta di lavoro', 'Non è andata', 'Aspetto risposta', 'Ho un altro colloquio']) assert.ok(buttons($).includes(b), b);
    $ = await open(applied({ at: at(-2), waiting: true }));
    assert.match(seen($, '.posting-body'), /Colloquio fatto .+: aspetti una risposta\./);
    assert.equal(menu($, 'A che punto è').chosen, 'Colloquio fatto');
    assert.match(seen($, '.posting-body'), /Se ne hai un altro, premi «Ho un altro colloquio»/);
    assert.ok(!buttons($).includes('Non è andata') && buttons($).includes('Ho un altro colloquio'));
  });

  it('promises the way there only with bus timetables', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('./markup.ts');
    const { InterviewPanel } = await import('../src/jobs/InterviewPanel.tsx');
    for (const bus of [true, false]) {
      const html = renderToStaticMarkup(createElement(InterviewPanel, { m: applied(null), profile, interview: null, bus, telegram: false, onChange: () => undefined }));
      assert.match(html, bus ? /qui sopra, nella candidatura: ti dico come arrivare in tempo\./ : /qui sopra, nella candidatura\./);
    }
  });

  it('opens on the recommended way there, the last to leave', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('./markup.ts');
    const { WayThere } = await import('../src/jobs/InterviewPanel.tsx');
    const outbound = ['07:06', '08:06', '09:06'].map((leave): Itinerary => ({ leave, arrive: '09:32', minutes: 26, transfers: 0, walkMeters: 0, legs: [], ...(leave === '09:06' && { best: true }) }));
    const result: RouteResult = { day: 'weekday-school', start: '09:50', end: '11:00', back: [], outbound, workplace: { address: 'Via Roma 1, Rho', lat: 45.5, lon: 9.2, source: 'manual', approximate: false } };
    const $ = load(renderToStaticMarkup(createElement(WayThere, { profile, i: applied({}).application!.interview!, result })));
    assert.match($('section').text(), /Esci alle 09:06/);
  });

  it('is written from «Preparati al colloquio» on a saved posting too, which then goes among the applications', async () => {
    const $ = await open(match({ userState: 'saved' }));
    assert.equal(form($).length, 1);
    assert.match(form($).text(), /L'annuncio passa in «Candidature»\./);
  });
});
