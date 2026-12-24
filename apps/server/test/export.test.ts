import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Match } from '../../../shared/types.ts';

process.env.TZ = 'Europe/Rome';
const { matchesCsv } = await import('../src/export.ts');

const match = (m: Partial<Match>): Match => ({
  jobId: 'jooble:1', profileId: 'p', source: 'jooble', title: 'Segretaria', company: 'Rossi srl', location: 'Bologna',
  url: 'https://example.com/1', postedAt: '2026-11-20T10:00:00Z', salary: null, contract: null,
  firstSeenAt: '2026-11-21T10:00:00Z', applyBy: null, closedAt: null, openCheck: null, status: 'scored', filterReason: null, score: 80, track: 'main', reasons: [],
  redFlags: [], error: null, userState: 'saved', application: null, notifiedAt: null, via: null, trust: 70, trustNotes: [], anonymous: false, companyAddress: null, employer: 'Rossi srl', publisher: null, employerAbout: null, companyAbout: null, companySite: null, companyWiki: null, companyBraveAt: null,
  companyPostings: 1, telegramMessageId: null, retryAfter: null, roles: [], facts: null, workMode: null, country: null, language: null, pay: null, distanceKm: null,
  distancePrecise: false, workAddress: null, workSource: 'area', workArea: null, busMinutes: null, busApprox: false, busWalk: false, partTime: false, excerpt: false, rating: null, tasteShift: 0, tasteNote: '', ...m,
});

describe('matchesCsv', () => {
  const lines = (csv: string) => csv.replace(/^﻿/, '').trim().split('\r\n');

  it('starts with a BOM and a semicolon header, and keeps only the asked states', () => {
    const csv = matchesCsv([match({}), match({ jobId: 'x', userState: 'new' }), match({ jobId: 'y', userState: 'applied' })], ['saved', 'applied']);
    assert.ok(csv.startsWith('﻿Stato;Titolo;'));
    assert.equal(lines(csv).length, 3);
    assert.match(lines(csv)[2]!, /^Candidatura inviata;/);
  });

  it('adds the application date, stage, interview and notes', () => {
    const applied = match({
      userState: 'applied',
      application: {
        at: '2026-11-25T10:00:00Z', stage: 'interview', notes: 'Chiedere del turno', remindedAt: null, remindAfter: null,
        interview: { at: '2026-12-09T09:00:00.000Z', zone: 'Europe/Rome', mode: 'online', where: '', waiting: false },
      },
    });
    const [header, row] = lines(matchesCsv([applied], ['applied']));
    assert.match(header!, /;Candidatura inviata il;Stato candidatura;Colloquio;Note$/);
    assert.match(row!, /;25\/11\/2026;Colloquio fissato;0?9\/12\/2026 10:00;Chiedere del turno$/);
  });

  it('adds the stars given and why («Ti piace?»)', () => {
    const rated = match({ score: 80, rating: { stars: 4, reasons: ['like-role', 'near-home'], note: 'orari comodi', at: '2026-12-01T10:00:00Z' } });
    const [header, row] = lines(matchesCsv([rated, match({ jobId: 'z', score: 70 })], ['saved']));
    assert.match(header!, /;Punteggio;Il tuo voto;Perché;Stipendio;/);
    assert.match(row!, /;80;4\/5;Mi piace il ruolo, Vicino a casa, orari comodi;/);
    assert.match(lines(matchesCsv([match({ score: 70 })], ['saved']))[1]!, /;70;;;/);
  });

  it('quotes semicolons and quotes', () => {
    const row = lines(matchesCsv([match({ title: 'Impiegata; "senior"' })], ['saved']))[1]!;
    assert.match(row, /;"Impiegata; ""senior""";/);
  });

  it('defuses cells that a spreadsheet would run as formulas', () => {
    const row = lines(matchesCsv([match({ employer: '=HYPERLINK("x")' })], ['saved']))[1]!;
    assert.match(row, /;"'=HYPERLINK\(""x""\)";/);
  });

  it('names the employer and who published the posting', () => {
    const row = lines(matchesCsv([match({ employer: null, employerAbout: 'negozio di abbigliamento', publisher: 'Atlas' })], ['saved']))[1]!;
    assert.match(row, /^Salvato;Segretaria;Negozio di abbigliamento;Atlas;Bologna;/);
  });

  it('marks estimated pay', () => {
    const row = lines(matchesCsv([match({ pay: { label: 'RAL ~25k', detail: '', estimated: true, ral: [25000, 25000], netMonthly: null, netDetail: null } })], ['saved']))[1]!;
    assert.match(row, /RAL ~25k \(stima\)/);
  });
});
