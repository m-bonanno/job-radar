import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { monthOf, payGap, todaysPay, type PayNow } from '../../../shared/career.ts';
import { payView } from '../../../shared/pay.ts';
import type { JobFacts, PayRow } from '../../../shared/types.ts';
import type { Match, Profile } from '../src/api.ts';
import { match } from './fixtures.ts';
import { render, seen } from './render.ts';

register('./tsx-loader.ts', import.meta.url);

// How much more a posting pays than now (#338): in the open posting only, on what is taken home, over 13 payments

const facts = (f: Partial<JobFacts>): JobFacts => ({
  pay: null, ccnl: null, level: null, contract: null, weeklyHours: null, workMode: null, experienceYears: null, benefits: [], ...f,
});
function posting(salary: string | null, f: Partial<JobFacts> = {}, more: Partial<Match> = {}): Match {
  const m = match({ jobId: 'x', salary, facts: facts(f), score: 80, status: 'scored', ...more });
  return { ...m, pay: payView({ ...m, facts: m.facts }) };
}
/** The pay of today, or of a job ended in June 2024 */
function today(pay: Partial<PayRow>, to = 'oggi'): PayNow {
  const row = { id: 'r', jobId: 'j', jobName: '', from: '2024-01', gross: null, net: null, hours: 40, ...pay };
  return todaysPay([{ id: 'j', role: 'Receptionist', employer: 'Alfa', place: '', from: 'gennaio 2024', to, points: [] }], [row], monthOf(2026, 12))!;
}
const net = (monthly: number, payments = 13) => ({ net: { monthly, payments } });
const gap = (m: Match, now: PayNow | null) => payGap(m, now)?.text;

describe('a posting\'s pay beside today\'s (#338)', () => {
  it('says more, less, the same, and a range', () => {
    const now = today(net(1400));
    assert.equal(gap(posting('1.580 € netti al mese'), now), '+180 € al mese rispetto a oggi');
    assert.equal(gap(posting('1.300 € netti al mese'), now), '-100 € al mese rispetto a oggi');
    assert.equal(gap(posting('1.404 € netti al mese'), now), 'come oggi');
    assert.equal(gap(posting('1.350 - 1.750 € netti al mese'), now), 'tra -50 e +350 € al mese rispetto a oggi');
    assert.equal(gap(posting('24.000 € lordi annui'), today({ gross: 24_000 })), 'come oggi');
  });

  it('counts both sides on 13 payments', () => {
    assert.equal(gap(posting('1.400 € netti al mese'), today(net(1300, 14))), 'come oggi');
    // Commerce has 14: 1.400 × 14 ÷ 13 = 1.508
    assert.equal(gap(posting('1.400 € netti al mese', { ccnl: 'CCNL Commercio' }), today(net(1400))), '+110 € al mese rispetto a oggi');
  });

  it('says «ultimo stipendio» to who isn\'t working now', () => {
    const last = today(net(1400), 'giugno 2024');
    assert.equal(gap(posting('1.580 € netti al mese'), last), '+180 € al mese rispetto al tuo ultimo stipendio');
    assert.equal(gap(posting('1.400 € netti al mese'), last), 'come il tuo ultimo stipendio');
    assert.match(payGap(posting('1.580 € netti al mese'), last)!.detail, /circa 1\.580 € contro 1\.400 € dell'ultimo stipendio/);
  });

  it('says the hours when they are not the same', () => {
    assert.equal(gap(posting('900 € netti al mese', { weeklyHours: 24 }), today(net(1400))), '-500 € al mese rispetto a oggi, con 24 ore invece di 40');
    const part = { ...net(900), hours: 24 };
    assert.equal(gap(posting('1.400 € netti al mese'), today(part)), '+500 € al mese rispetto a oggi, contando 40 ore: oggi ne fai 24');
    assert.equal(gap(posting('1.400 € netti al mese'), today(part, 'giugno 2024')),
      '+500 € al mese rispetto al tuo ultimo stipendio, contando 40 ore: prima ne facevi 24');
    assert.equal(gap(posting('1.000 € netti al mese', {}, { partTime: true }), today(part)), '+100 € al mese rispetto a oggi', 'a month\'s pay is its part-time\'s');
  });

  it('marks an estimate, and a figure said to be neither gross nor net', () => {
    const now = today({ gross: 22_000 });
    assert.equal(payGap(posting('24.000 € lordi annui'), now)!.estimated, false);
    assert.equal(payGap(posting(null, {}, { roles: ['Commesso/a'] }), now)!.estimated, true);
    const unsaid = payGap(posting('1.800 € al mese'), now)!;
    assert.equal(unsaid.estimated, true);
    assert.match(unsaid.detail, /non dice se la cifra è lorda o netta: qui è letta come lorda/);
    assert.equal(payGap(posting('1.500 € netti al mese'), today(net(1400)))!.estimated, true, 'one\'s own gross is worked out');
  });

  it('counts an apprentice\'s contributions, which are lower', () => {
    const now = today({ gross: 22_000 });
    assert.match(gap(posting('22.000 € lordi annui', { contract: 'apprendistato' }), now)!, /^\+\d+ € al mese/);
  });

  it('says nothing without a pay on both sides, or for a part-time whose pay counts a full week', () => {
    const now = today(net(1400));
    assert.equal(gap(posting(null), now), undefined);
    assert.equal(gap(posting('1.500 € netti al mese'), null), undefined);
    assert.equal(gap(posting('9 € lordi all\'ora', {}, { partTime: true }), now), undefined);
    assert.equal(gap(posting(null, {}, { roles: ['Commesso/a'], partTime: true }), now), undefined);
    assert.ok(gap(posting('9 € lordi all\'ora', { weeklyHours: 20 }, { partTime: true }), now));
  });

  it('is in the open posting, on a computer and on a phone, never on a card of the list', async () => {
    const profile = {
      id: 'p', name: 'Alex', tracks: [{ id: 'main', label: 'Negozi', priority: 1, queries: ['commessa'] }],
      location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 20, allowedPlaces: [], allowRemote: false },
      hours: [], shiftsOk: false, exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: false, minScore: 75, brief: true },
    } as unknown as Profile;
    const m = posting('24.000 € lordi annui');
    const now = { today: today({ gross: 22_000 }) };
    for (const phone of [false, true]) {
      assert.match(seen(await render(m, profile, { open: true, phone, ...now }), '.key-facts'), /\+\d+ € al mese rispetto a oggi/);
    }
    assert.doesNotMatch((await render(m, profile, now)).text(), /rispetto a oggi/);
    assert.doesNotMatch((await render(m, profile, { open: true })).text(), /rispetto a/);
  });
});
