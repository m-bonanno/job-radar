import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { payView } from '../../../shared/pay.ts';
import type { CoverLetter, JobFacts } from '../../../shared/types.ts';
import { clipWords, payNote } from '../src/lib/format.ts';
import { isDirty, syncLetter } from '../src/lib/letter.ts';
import { viaNote } from '../src/lib/matches.ts';
import { aggregatorOf, viaName } from '../../../shared/sources.ts';

// The parts of the open posting in the web UI (lib/letter.ts, lib/format.ts)

const letter = (l: Partial<CoverLetter> = {}): CoverLetter => ({
  subject: 'Candidatura', email: 'Gentile azienda,', message: 'Buongiorno,', updatedAt: '2026-12-02T10:00:00.000Z', edited: false, ...l,
});

describe('syncLetter', () => {
  it('takes the letter of a posting loaded again when nothing is being edited', () => {
    const loaded = letter({ updatedAt: '2026-12-02T11:00:00.000Z' });
    assert.deepEqual(syncLetter({ letter: null, draft: null }, loaded), { letter: loaded, draft: loaded });
    const shown = letter();
    assert.deepEqual(syncLetter({ letter: shown, draft: shown }, loaded), { letter: loaded, draft: loaded });
  });

  it('never throws away edits not saved yet', () => {
    const shown = letter();
    const state = { letter: shown, draft: { ...shown, email: 'Gentile azienda, vorrei…' } };
    assert.equal(isDirty(state), true);
    assert.equal(syncLetter(state, letter({ updatedAt: '2026-12-02T11:00:00.000Z' })), state);
  });

  it('keeps a letter written while an older load was on its way', () => {
    const fresh = letter({ updatedAt: '2026-12-02T12:00:00.000Z' });
    const state = { letter: fresh, draft: fresh };
    assert.equal(syncLetter(state, null), state);
    assert.equal(syncLetter(state, letter()), state);
    assert.equal(syncLetter(state, { ...fresh }), state);
  });
});

describe('clipWords', () => {
  it('cuts a long text at a word, with an ellipsis, and leaves a short one alone', () => {
    const about = 'Panificio artigianale di Curno, attivo dal 1985, con due punti vendita in provincia di Bergamo.';
    assert.equal(clipWords(about, 80), 'Panificio artigianale di Curno, attivo dal 1985, con due punti vendita in…');
    assert.ok(clipWords(about, 80).length <= 81);
    assert.equal(clipWords('Studio dentistico a Bergamo.', 80), 'Studio dentistico a Bergamo.');
    assert.equal(clipWords('Supercalifragilistichespiralidoso', 10), 'Supercalif…');
  });
});

describe('payNote', () => {
  const facts = (f: Partial<JobFacts>): JobFacts => ({
    pay: null, ccnl: null, level: null, contract: null, weeklyHours: null, workMode: null, experienceYears: null, benefits: [], ...f,
  });
  const view = (salary: string | null, f: Partial<JobFacts> = {}) =>
    payView({ salary, facts: facts(f), roles: ['Impiegato/a amministrativo/a'] });

  it('writes out the yearly conversion and the monthly payments', () => {
    assert.match(payNote(view('1.400 €/mese'))!, /mensilità/);
    assert.match(payNote(view('12 €/ora'))!, /Su un anno/);
  });

  it('writes out how an estimate was made', () => {
    const estimate = view(null, { ccnl: 'Commercio', level: '4' });
    assert.equal(estimate?.estimated, true);
    assert.equal(payNote(estimate), estimate!.detail);
  });

  it('says nothing when the posting gives a yearly figure: the facts already show it', () => {
    assert.equal(payNote(view('26.000 - 30.000 € l\'anno')), null);
    assert.equal(payNote(null), null);
  });
});

describe('a posting that came through a site gathering others (#110 follow-up)', () => {
  it('says where the link leads and to look on the employer\'s own site', () => {
    const note = viaNote({ source: 'freehire', via: 'whatjobs-it', company: 'Studio Esempio' });
    assert.ok(note?.startsWith("freehire l'ha preso da WhatJobs"));
    assert.ok(note?.endsWith('cercala sul sito di Studio Esempio.'));
    assert.ok(!viaNote({ source: 'freehire', via: 'whatjobs-it', company: null })?.includes('cercala'));
  });
  it('says nothing for a careers page or an unknown origin', () => {
    assert.equal(viaNote({ source: 'freehire', via: 'teamtailor', company: 'Atlas' }), null);
    assert.equal(viaNote({ source: 'freehire', via: null, company: 'Atlas' }), null);
    assert.equal(aggregatorOf('careerjet_it'), 'Careerjet');
    assert.equal(aggregatorOf('workday'), null);
  });
  it("names LinkedIn as the origin, without the note: the offer is LinkedIn's own (#334)", () => {
    assert.equal(viaName('linkedin'), 'LinkedIn');
    assert.equal(viaName('whatjobs-it'), 'WhatJobs');
    assert.equal(viaName('teamtailor'), null);
    assert.equal(viaName(null), null);
    assert.equal(viaNote({ source: 'freehire', via: 'linkedin', company: 'Atlas' }), null);
  });
});
