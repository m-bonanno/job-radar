import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { arrivesText, digestMessage, jobKeyboard, jobMessage, quietDayMessage, unscoredDigestMessage } from '../src/messages.ts';
import { DIGEST_NO_AI_MAX, followUpDue } from '../../../shared/rules.ts';
import type { Match, Profile } from '../../../shared/types.ts';

const match = (m: Partial<Match>): Match => ({
  jobId: 'freehire:0f8fad5b-d9cb-469f-a165-70867728950e', profileId: 'p', source: 'freehire', title: 'Segretario/a',
  company: 'Rossi & Figli srl', location: 'Rho', url: 'https://example.com/1', postedAt: null, salary: null, contract: null,
  firstSeenAt: '2026-11-21T10:00:00Z', applyBy: null, closedAt: null, openCheck: null, status: 'scored', filterReason: null, score: 82, track: 'main',
  reasons: ['Anna ha già gestito un centralino'], redFlags: [], error: null, userState: 'new', application: null,
  notifiedAt: null, via: null, trust: 75, trustNotes: [], anonymous: false, companyAddress: null, employer: 'Rossi & Figli srl', publisher: null, employerAbout: null, companyAbout: null, companySite: null, companyWiki: null, companyBraveAt: null, companyPostings: 1, telegramMessageId: null,
  retryAfter: null, roles: [], facts: null, workMode: null, country: null, language: null, pay: null, distanceKm: null, distancePrecise: false, workAddress: null,
  workSource: 'area', workArea: null, busMinutes: null, busApprox: false, busWalk: false, partTime: false, excerpt: false, rating: null, tasteShift: 0, tasteNote: '', ...m,
});

const profile = (notify: Partial<Profile['notify']> = {}) => ({
  name: 'Anna Rossi', tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: [] }],
  location: { searchWhere: 'Milano' }, home: { address: 'Via Roma 1, 20121 Milano' },
  notify: { telegram: true, minScore: 70, ...notify },
}) as unknown as Profile;

describe('jobKeyboard', () => {
  it('fits Telegram\'s 64-byte button data, with a long row number', () => {
    for (const state of ['new', 'saved', 'applied', 'hidden', 'expired'] as const) {
      for (const row of jobKeyboard('9999999999:ab12cd', state).inline_keyboard.flat()) {
        assert.ok(Buffer.byteLength(row.callback_data) <= 64, row.callback_data);
        assert.match(row.callback_data, /^jr:[shanic1-5]:9999999999:ab12cd$/);
      }
    }
  });

  it('offers save, hide and applied for a new job, and undo once saved, with the five stars last', () => {
    const labels = (s: Parameters<typeof jobKeyboard>[1]) => jobKeyboard('1:aaaaaa', s).inline_keyboard.flat().map((b) => b.callback_data.split(':')[1]);
    const stars = ['1', '2', '3', '4', '5'];
    assert.deepEqual(labels('new'), ['s', 'h', 'a', ...stars]);
    assert.deepEqual(labels('saved'), ['n', 'h', 'a', ...stars]);
    assert.deepEqual(labels('applied'), ['i', 'c', ...stars]);
    assert.deepEqual(labels('hidden'), ['n', ...stars]);
    assert.deepEqual(labels('expired'), ['n', ...stars]);
  });

  it('numbers the stars and fills as many as the posting was given', () => {
    const row = (stars: number | null) => jobKeyboard('1:aaaaaa', 'new', stars).inline_keyboard.at(-1)!.map((b) => b.text).join(' ');
    assert.equal(row(null), '1☆ 2☆ 3☆ 4☆ 5☆');
    assert.equal(row(3), '1⭐ 2⭐ 3⭐ 4☆ 5☆');
    assert.equal(row(5), '1⭐ 2⭐ 3⭐ 4⭐ 5⭐');
  });
});

describe('jobMessage', () => {
  it('escapes HTML and includes the AI reasons with the name', () => {
    const text = jobMessage(match({}), profile());
    assert.match(text, /Rossi &amp; Figli srl/);
    assert.match(text, /Molto adatto \(82\/100\)/);
    assert.match(text, /Anna ha già gestito un centralino/);
  });

  it('leaves out the reasons and the track in the brief version', () => {
    const text = jobMessage(match({}), profile({ brief: true }));
    assert.doesNotMatch(text, /Anna|centralino|Ufficio/);
    assert.match(text, /Segretario\/a/);
    assert.match(text, /href="https:\/\/example.com\/1"/);
  });

  it('says the pay in the brief version, never the distance from home or the bus', () => {
    const near = { distanceKm: 3.2, distancePrecise: true, busMinutes: 25 };
    const text = jobMessage(match({ ...near, pay: pay(false) }), profile({ brief: true }));
    assert.match(text, /📍 Rho\n💶 1\.400–1\.600 € lordi al mese\n🎯/);
    assert.doesNotMatch(text, /km|casa|🚌|min\b/);
    assert.match(jobMessage(match({ pay: pay(true) }), profile({ brief: true })), /💶 circa 25\.000 € lordi l'anno \(stima\)\n/);
    assert.doesNotMatch(jobMessage(match({}), profile({ brief: true })), /💶/);
  });

  it('says the distance from home where the web app shows it: not to the centre of the home\'s own town nearby', () => {
    const line = (m: Partial<Match>) => jobMessage(match(m), profile()).split('\n').find((l) => l.startsWith('📍'));
    // Only the town: the km are to its centre, and say so
    assert.equal(line({ distanceKm: 13, busMinutes: 40, busApprox: true }), "📍 Rho · circa 13 km in linea d'aria da casa al centro · 🚌 circa 40 min");
    assert.equal(line({ distanceKm: 12, workArea: 'Borgo Prova' }), "📍 Rho · circa 12 km in linea d'aria da casa al centro di Borgo Prova");
    // A street without a house number: somewhere along it
    assert.equal(line({ distanceKm: 11, workSource: 'posting' }), "📍 Rho · circa 11 km in linea d'aria da casa");
    assert.equal(line({ location: 'Milano', distanceKm: 3.2, distancePrecise: true }), "📍 Milano · 3,2 km in linea d'aria da casa");
    assert.equal(line({ location: 'Milano', distanceKm: 1.8 }), '📍 Milano');
    // Home far from the centre of its own town: the centre is a fair estimate
    assert.equal(line({ location: 'Milano', distanceKm: 6.7, busMinutes: 35, busApprox: true }), "📍 Milano · circa 6,7 km in linea d'aria da casa al centro · 🚌 circa 35 min");
    // A short walk beats the buses
    assert.equal(line({ location: 'Milano', distanceKm: 0.8, distancePrecise: true, busMinutes: 13, busWalk: true }), "📍 Milano · 0,8 km in linea d'aria da casa · 🚶 13 min a piedi");
  });
});

/** A pay as payView() gives it: from the posting, or estimated from the CCNL */
function pay(estimated: boolean): NonNullable<Match['pay']> {
  return {
    label: estimated ? "circa 25.000 € lordi l'anno" : '1.400–1.600 € lordi al mese', detail: '', estimated,
    ral: [25_000, 25_000], netMonthly: [1450, 1450], netDetail: null,
  };
}

describe('a posting that leaves the employer unnamed («Azienda non indicata»)', () => {
  const unnamed = match({ employer: null, publisher: 'Selezioni Rapide', trust: 60, anonymous: true });
  const ASK = /❓ Azienda non indicata: chiedi il nome dell'azienda prima di mandare il CV/;

  it('reminds to ask for the name, in the full and in the brief version, instead of the trust line', () => {
    const full = jobMessage(unnamed, profile());
    assert.match(full, ASK);
    assert.doesNotMatch(full, /Affidabilità annuncio/);
    assert.match(jobMessage(unnamed, profile({ brief: true })), ASK);
    assert.match(digestMessage([unnamed], profile()), ASK);
  });

  it('says nothing of it for a named employer or a suspicious posting (never sent anyway)', () => {
    assert.doesNotMatch(jobMessage(match({}), profile({ brief: true })), ASK);
    assert.match(jobMessage(match({}), profile()), /Affidabilità annuncio: alta \(75\/100\)/);
    assert.doesNotMatch(jobMessage(match({ ...unnamed, trust: 30 }), profile()), ASK);
  });
});

describe('a posting through a staffing agency (#232)', () => {
  const viaAgency = match({ employer: null, publisher: 'Orizzonti ApL', location: 'Bergamo', trust: 65 });

  it('says the agency publishes it, in the alert and in the summary', () => {
    const line = "🏢 Azienda non indicata · tramite l'agenzia Orizzonti ApL";
    assert.ok(jobMessage(viaAgency, profile()).includes(line), jobMessage(viaAgency, profile()));
    assert.ok(jobMessage(viaAgency, profile({ brief: true })).includes(`${line}  📍 Bergamo`));
    assert.match(digestMessage([viaAgency], profile()), /\nAzienda non indicata · tramite l'agenzia Orizzonti ApL · Bergamo\n/);
  });

  it('keeps what the posting says about the employer, and a named one', () => {
    const about = match({ ...viaAgency, employerAbout: 'studio professionale cliente' });
    assert.match(digestMessage([about], profile()), /Studio professionale cliente · tramite l'agenzia Orizzonti ApL · Bergamo/);
    const named = match({ ...viaAgency, employer: 'Bar Centrale' });
    assert.match(jobMessage(named, profile()), /🏢 Bar Centrale · tramite l'agenzia Orizzonti ApL/);
  });

  it('calls a publisher that is not a staffing agency by its name only', () => {
    assert.match(jobMessage(match({ employer: 'Bar Centrale', publisher: 'Annunci Veloci' }), profile()), /🏢 Bar Centrale · tramite Annunci Veloci\n/);
  });

  it('says «Azienda non indicata» once, in the reminder to ask for the name', () => {
    const unnamed = match({ employer: null, publisher: 'Selezioni Rapide', trust: 60, anonymous: true });
    for (const text of [jobMessage(unnamed, profile()), jobMessage(unnamed, profile({ brief: true })), digestMessage([unnamed], profile())]) {
      assert.equal(text.split('Azienda non indicata').length - 1, 1, text);
      assert.match(text, /Pubblicato da Selezioni Rapide/);
    }
  });

  it('keeps «Azienda non indicata» in the summary without an AI, which has no reminder to ask', () => {
    // Trust and «anonymous» kept from an earlier scoring on a profile that now has no AI (Rivaluta, requeueUnnamed)
    const pending = match({ employer: null, publisher: 'Selezioni Rapide', location: 'Bergamo', trust: 60, anonymous: true, status: 'pending', score: null });
    const text = unscoredDigestMessage([pending], profile(), false);
    assert.match(text, /\nAzienda non indicata · tramite Selezioni Rapide · Bergamo\n/, text);
    assert.doesNotMatch(text, /Pubblicato da/);
  });
});

describe('digestMessage', () => {
  it('lists the best ten and counts the rest', () => {
    const jobs = Array.from({ length: 12 }, (_, i) => match({ jobId: String(i), title: `Lavoro ${i + 1}` }));
    const text = digestMessage(jobs, profile());
    assert.match(text, /^📬 <b>12 annunci nuovi<\/b>/);
    assert.match(text, /10\. <b>Lavoro 10<\/b>/);
    assert.doesNotMatch(text, /Lavoro 11/);
    assert.match(text, /altri 2 in Job Radar/);
    assert.ok(text.length < 4096);
  });

  it('says the pay in the brief version too, marking the estimates', () => {
    const text = digestMessage([match({ pay: pay(false) }), match({ jobId: '2', pay: pay(true) })], profile({ brief: true }));
    assert.match(text, /🎯 Molto adatto \(82\/100\) · 💶 netto circa 1\.450 €\/mese · <a/);
    assert.match(text, /💶 netto circa 1\.450 €\/mese \(stima\) · <a/);
  });
});

describe('a summary of postings with the longest names', () => {
  // Telegram counts what is left once the tags are read, and refuses more than 4096 characters
  const visible = (html: string) => load(html, null, false).root().text().length;
  const longest = Array.from({ length: 200 }, (_, i) => match({
    jobId: String(i), source: i % 2 ? 'adzuna' : 'cliclavoro', title: 't'.repeat(1000), employer: null, publisher: 'c'.repeat(1000),
    location: 'Milano, Lombardia, Italia; '.repeat(37), pay: pay(true), trust: 60, anonymous: true, distanceKm: 40,
  }));

  it('still fits one Telegram message, with an AI and without', () => {
    for (const text of [digestMessage(longest, profile()), unscoredDigestMessage(longest, profile(), true)]) {
      assert.ok(visible(text) <= 4096, `${visible(text)} characters`);
      assert.match(text, /…e altri 19[02] in Job Radar\./);
    }
  });

  it('cuts nothing of the usual ones, and keeps the town of the others', () => {
    const line = (m: Partial<Match>) => digestMessage([match({ employer: null, publisher: 'Orizzonti ApL', ...m })], profile()).split('\n')[3]!;
    assert.equal(line({ employerAbout: 'studio professionale cliente', location: 'Sesto San Giovanni, Milano' }),
      "Studio professionale cliente · tramite l'agenzia Orizzonti ApL · Sesto San Giovanni, Milano");
    assert.match(line({ employerAbout: 'azienda metalmeccanica specializzata in lavorazioni meccaniche di precisione', location: 'Cologno Monzese, Lombardia, Italia' }),
      /^Azienda metalmeccanica .*… · Cologno Monzese, Lombardia, Italia$/);
    assert.match(line({ publisher: null, trust: 60, anonymous: true, location: 'Rho, Milano, '.repeat(20) }), /^Rho, Milano, .{100,110}…$/);
  });
});

describe('followUpDue', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  const app = (at: string, stage: 'sent' | 'reply' = 'sent') => ({ at, stage, notes: '', remindedAt: null, remindAfter: null, interview: null });
  it('is due after the given days without an answer', () => {
    assert.equal(followUpDue(app('2026-12-01T12:00:00Z'), 7, now), 9);
    assert.equal(followUpDue(app('2026-12-05T12:00:00Z'), 7, now), null);
  });
  it('is never due once they answered, or with reminders off', () => {
    assert.equal(followUpDue(app('2026-11-01T12:00:00Z', 'reply'), 7, now), null);
    assert.equal(followUpDue(app('2026-11-01T12:00:00Z'), 0, now), null);
  });
  it('waits while it is put off («Ho sollecitato», «Ricordamelo tra 4 giorni»), then counts from the day sent', () => {
    const putOff = (until: string) => ({ ...app('2026-12-01T12:00:00Z'), remindedAt: '2026-12-08T12:00:00Z', remindAfter: until });
    assert.equal(followUpDue(putOff('2026-12-12T12:00:00Z'), 7, now), null);
    assert.equal(followUpDue(putOff('2026-12-10T11:00:00Z'), 7, now), 9);
  });
});

describe('the daily summary without an AI (#225)', () => {
  const unscored = (i: number, m: Partial<Match> = {}) => match({
    jobId: String(i), title: `Lavoro ${i}`, status: 'pending', score: null, trust: null, reasons: [], location: 'Pavia', ...m,
  });

  it('lists the postings in the order given, at most eight, with no score, and counts the rest', () => {
    const jobs = Array.from({ length: 11 }, (_, i) => unscored(i + 1, { distanceKm: i + 1 }));
    const text = unscoredDigestMessage(jobs, profile(), true);
    assert.equal(DIGEST_NO_AI_MAX, 8);
    assert.match(text, /^📬 <b>11 annunci nuovi<\/b>: ecco i più vicini a casa\nSenza AI non hanno un punteggio: sono quelli che rispettano le regole del profilo\./);
    assert.match(text, /1\. <b>Lavoro 1<\/b>[^]*8\. <b>Lavoro 8<\/b>/);
    assert.doesNotMatch(text, /Lavoro 9/);
    assert.match(text, /…e altri 3 in Job Radar\./);
    assert.doesNotMatch(text, /🎯|punteggio da|\/100/);
    assert.match(text, /📍 circa 1 km in linea d'aria da casa al centro · <a href="https:\/\/example\.com\/1">Apri<\/a>/);
    assert.match(unscoredDigestMessage(jobs, profile(), false), /: ecco i più recenti\n/);
    assert.ok(text.length < 4096);
  });

  it('says only how many when they all fit, and the distance never in brief messages', () => {
    const jobs = [unscored(1, { distanceKm: 4, pay: pay(true) }), unscored(2)];
    const full = unscoredDigestMessage(jobs, profile(), true);
    assert.match(full, /^📬 <b>2 annunci nuovi<\/b>\n/);
    assert.match(full, /📍 circa 4 km in linea d'aria da casa al centro · 💶 netto circa 1\.450 €\/mese \(stima\) · <a/);
    assert.doesNotMatch(full, /altri/);
    const brief = unscoredDigestMessage(jobs, profile({ brief: true }), true);
    assert.doesNotMatch(brief, /📍|km/);
    assert.match(brief, /^💶 netto circa 1\.450 €\/mese \(stima\) · <a/m);
    assert.match(unscoredDigestMessage([unscored(1)], profile(), false), /^📬 <b>1 annuncio nuovo<\/b>\n/);
  });

  it('says what the chat will get: the summary, or where to choose one', () => {
    assert.equal(arrivesText(profile(), 'Anna', false), 'qui arriveranno i nuovi annunci adatti a Anna (punteggio da 70 in su).');
    assert.equal(arrivesText(profile({ digestHour: 9 }), 'Anna', true),
      'qui arriverà ogni giorno alle 9:00 il riepilogo degli annunci nuovi per Anna che rispettano le regole del profilo (senza AI non hanno un punteggio).');
    assert.match(arrivesText(profile(), 'Anna', true), /^senza AI gli annunci di Anna arrivano solo nel riepilogo del giorno: scegli l'ora in Job Radar → Profilo → Avvisi\.$/);
  });

  it('tells a quiet day by the rules, not by a score', () => {
    assert.equal(quietDayMessage(12, 75, true),
      '📭 Oggi nessun annuncio nuovo che rispetti le regole del profilo. Il radar funziona: 12 annunci letti nelle ultime 24 ore.');
    assert.match(quietDayMessage(12, 75), /^📭 Oggi nessun annuncio nuovo con punteggio da 75 in su\./);
    // No posting read at all: it may be a quiet place or a radar that stopped today
    assert.match(quietDayMessage(0, 75), /in su\. Nessun annuncio letto nelle ultime 24 ore\.$/);
  });
});
