import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import type { Match } from '../../../shared/types.ts';

// «Preparati al colloquio» (#268): the questions from the profile's AI (a fake llama-server: no request leaves), what
// to bring, what the contract must give, and the page as one Telegram message. Invented data only.
process.env.DATA_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
process.env.PRIVATE_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
const { interviewMessage, writeInterviewPrep } = await import('../src/interview.ts');
const { contractLines } = await import('../../../shared/pay.ts');
const { whatToBring } = await import('../../../shared/interview.ts');
const { createProfile } = await import('../src/profiles.ts');
import type { JobRow } from '../src/db.ts';

const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
});

/** A fake llama-server that answers `content` and keeps what it was asked */
function fakeLlm(content: string) {
  const asked: string[] = [];
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    if (String(url).endsWith('/api/version')) return new Response('', { status: 404 });
    asked.push(String(init?.body));
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content } }] }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  return asked;
}

const created = createProfile({ name: 'Alex Prova', town: 'Borgo Inventato', queries: ['segretario'] });
assert.ok(typeof created !== 'string');
const profile = { ...created, home: { address: 'Via Inventata 1, Borgo Inventato', lat: 45.5, lon: 9.2 } };

const job = {
  id: 'j1', title: 'Segretario/a <studio>', company: 'Studio Prova', location: 'Borgo Inventato', description: 'Agenda e telefono.',
  facts: null,
} as unknown as JobRow;

const match = (over: Partial<Match> = {}): Match => ({
  jobId: 'j1', profileId: profile.id, title: 'Segretario/a <studio>', company: 'Studio & Prova', location: 'Borgo Inventato',
  workAddress: 'Via del Lavoro 2, Borgo Inventato', salary: null, roles: ['Segretario/a'], facts: null,
  asked: [{ id: 'haccp', plus: false }, { id: 'turni', plus: false }], ...over,
} as Match);

describe('preparati al colloquio', () => {
  it('asks the profile\'s AI for the questions from the CV and the posting, and keeps only what it should', async () => {
    const asked = fakeLlm(JSON.stringify({
      questions: [{ question: 'Come gestisci l\'agenda?', hint: 'Racconta lo studio dove hai lavorato.' }, { question: '', hint: 'x' }],
      toAsk: ['Che orari sono?', 'Quando si inizia?'],
    }));
    const prep = await writeInterviewPrep(job, profile);
    assert.deepEqual(prep.questions, [{ question: 'Come gestisci l\'agenda?', hint: 'Racconta lo studio dove hai lavorato.' }]);
    assert.deepEqual(prep.toAsk, ['Che orari sono?', 'Quando si inizia?']);
    assert.match(asked[0]!, /never invent experience/);
    assert.match(asked[0]!, /Segretario\/a <studio>/);
  });

  it('fails when the AI writes no question', async () => {
    fakeLlm(JSON.stringify({ questions: [], toAsk: [] }));
    await assert.rejects(writeInterviewPrep(job, profile), /non ha scritto le domande/);
  });

  it('what to bring: the papers, then what the posting asks that the person has (or may have)', () => {
    const asked = [{ id: 'haccp' as const, plus: false }, { id: 'patente-c' as const, plus: true }, { id: 'notte' as const, plus: false }];
    const unknown = whatToBring(asked, undefined);
    assert.ok(unknown.some((l) => /codice fiscale/.test(l)));
    assert.ok(unknown.includes('Attestato HACCP, se ce l\'hai: serve per questo lavoro.'));
    assert.ok(!unknown.some((l) => /notte/i.test(l)));
    const has = whatToBring(asked, ['haccp']);
    assert.ok(has.includes('Attestato HACCP: serve per questo lavoro.'));
    assert.ok(!has.some((l) => /Patente C/.test(l)));
  });

  it('what the contract must give: the CCNL and level the posting names, else the usual ones, said so', () => {
    const stated = contractLines({ salary: null, roles: ['Segretario/a'], facts: { ccnl: 'Commercio terziario', level: '3' } as never });
    assert.match(stated[0]!, /Commercio, come dice l'annuncio/);
    assert.match(stated[1]!, /3° livello, come dice l'annuncio/);
    assert.match(stated[2]!, /€ lordi al mese a tempo pieno, circa .* € netti, per 14 mensilità/);
    assert.ok(stated.some((l) => /D\.Lgs\. 66\/2003/.test(l)));
    const usual = contractLines({ salary: null, roles: ['Segretario/a'], facts: { weeklyHours: 20 } as never });
    assert.match(usual[0]!, /probabilmente Commercio, quello usato di solito per segretario\/a/);
    assert.match(usual[1]!, /4° livello, quello usato di solito/);
    assert.match(usual[2]!, /per 20 ore a settimana/);
    // A CCNL Job Radar has no tables for: named, never swapped for the role's usual one
    const unknown = contractLines({ salary: null, roles: ['Segretario/a'], facts: { ccnl: 'AGIDAE', level: '4' } as never });
    assert.match(unknown[0]!, /nomina il contratto «AGIDAE», ma Job Radar non ha le sue tabelle/);
    assert.ok(!unknown.some((l) => /Commercio|€/.test(l)));
    assert.match(contractLines({ salary: null, roles: ['Segretario/a'], facts: { ccnl: 'Non profit' } as never })[0]!, /nomina il contratto «Non profit»/);
    // Words that name none, the posting's own or the AI's when it finds none
    for (const ccnl of ['CCNL di categoria', 'C.C.N.L. del settore', 'contratto nazionale applicabile', 'non indicato', 'CCNL non specificato', 'Non disponibile', 'da definire']) {
      const generic = contractLines({ salary: null, roles: ['Segretario/a'], facts: { ccnl } as never });
      assert.match(generic[0]!, /probabilmente Commercio/, ccnl);
    }
    assert.match(contractLines({ salary: null, roles: [], facts: null })[0]!, /non dice il contratto nazionale/);
    assert.match(contractLines({ salary: null, roles: [], facts: { contract: 'stage' } as never })[0]!, /È uno stage/);
  });

  it('the Telegram message: escaped, with the way there from home, the questions when written, and short enough', () => {
    const html = interviewMessage(match({
      interview: { questions: [{ question: 'Perché <noi>?', hint: 'Dal CV.' }], toAsk: ['Orari?'], updatedAt: '2026-12-07T10:00:00Z' },
      userState: 'applied',
      application: {
        at: '2026-12-01T10:00:00Z', stage: 'interview', notes: '', remindedAt: null, remindAfter: null,
        interview: { at: '2026-12-08T09:00:00.000Z', zone: 'Europe/Rome', mode: 'place', where: '', waiting: false },
      },
    }), profile, Date.parse('2026-12-07T10:00:00Z'));
    assert.match(html, /<b>Segretario\/a &lt;studio&gt;<\/b> · Studio &amp; Prova/);
    assert.match(html, /Quando: martedì 8 dicembre alle 10:00/);
    assert.match(html, /<a href="https:\/\/www\.google\.com\/maps\/dir\/\?api=1&amp;origin=Via\+Inventata/);
    assert.match(html, /1\. Perché &lt;noi&gt;\?/);
    assert.match(html, /• Attestato HACCP, se ce l'hai/);
    assert.match(html, /<b>Cosa deve darti il contratto<\/b>/);
    const long = interviewMessage(match({
      interview: { questions: Array.from({ length: 8 }, (_, i) => ({ question: `Domanda ${i} ${'x'.repeat(190)}`, hint: 'y'.repeat(400) })), toAsk: [], updatedAt: '' },
    }), profile);
    assert.ok(long.length <= 4000);
    assert.match(long, /…$/);
    assert.match(long, /Cosa deve darti il contratto/);
  });
});
