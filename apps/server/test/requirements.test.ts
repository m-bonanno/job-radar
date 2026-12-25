import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { haveIt, missingBlocking, requirementsOf } from '../../../shared/requirements.ts';

// What a posting asks the person to have or be available for (#265), read with fixed rules (shared/requirements.ts)

const ids = (text: string) => requirementsOf(text).map((a) => `${a.id}${a.plus ? '?' : ''}`);

describe('requirementsOf (#265)', () => {
  it('reads driving licences after «patente», with their letters', () => {
    assert.deepEqual(ids('Requisiti: patente B, automunito.'), ['patente-b']);
    assert.deepEqual(ids('Autista con patente C e CE, CQC merci in corso di validità'), ['patente-c', 'patente-ce', 'cqc']);
    assert.deepEqual(ids('Richiesta patente di guida cat. D e carta di qualificazione del conducente.'), ['patente-d', 'cqc']);
    assert.deepEqual(ids('Patente C1 gradita.'), ['patente-c?']);
  });

  it('reads certificates and qualifications', () => {
    assert.deepEqual(ids('Necessario attestato HACCP. Uso del muletto.'), ['haccp', 'muletto']);
    assert.deepEqual(ids('Qualifica OSS obbligatoria'), ['oss']);
    assert.deepEqual(ids('Formazione generale sulla sicurezza (D.Lgs 81/08) e corso antincendio'), ['sicurezza', 'antincendio']);
    assert.deepEqual(ids('Patentino PLE e carrello elevatore'), ['muletto', 'ple']);
  });

  it('reads availability, and skips what a clause says is not needed', () => {
    assert.deepEqual(ids('Disponibilità a lavorare su turni, anche nel weekend e festivi'), ['turni', 'weekend']);
    assert.deepEqual(ids('Orario dal lunedì al sabato. Disponibilità a trasferte.'), ['weekend', 'trasferte']);
    assert.deepEqual(ids('Turno notturno 22-6'), ['turni', 'notte']);
    assert.deepEqual(ids('Orario 9-18, sabato e domenica liberi.'), []);
    assert.deepEqual(ids('Non è richiesta la patente. Mai di notte.'), []);
    assert.deepEqual(ids('Lavoro senza turni, anche senza esperienza'), []);
  });

  it('marks what is only welcome, unless another clause asks it as a must', () => {
    assert.deepEqual(ids('Costituisce titolo preferenziale l\'attestato HACCP.'), ['haccp?']);
    assert.deepEqual(ids('HACCP gradito. Obbligatorio HACCP.'), ['haccp']);
  });

  it('counts OSS, ASA and ADR in the title or where they are asked, not for colleagues and goods; in a CV always', () => {
    assert.deepEqual(ids('Infermiere/a\nLavorerai in équipe con medici, OSS e ASA.'), []);
    assert.deepEqual(ids('Impiegato/a in una RSA\nPresenze di OSS e ASA, bolle di trasporto ADR.'), []);
    assert.deepEqual(ids('Operatrice Socio Sanitaria'), ['oss']);
    assert.deepEqual(ids('Assistenza in RSA\nRichiesto attestato OSS.'), ['oss']);
    assert.deepEqual(ids('Autista\nPatente CE, CQC e ADR.'), ['patente-ce', 'cqc', 'adr']);
    // Asked in plain words, as an item of a list, or in a title of more than one phrase
    for (const text of ['Assistente\nCerchiamo OSS per una RSA', 'Assistente\nSi ricercano urgentemente OSS', 'Assistente\nRequisiti: OSS', 'Assistente\nFigura: OSS',
      'Assistente\nRequisiti\n- turni\n- OSS', 'Rif. 123. OSS per RSA', 'RSA • OSS', 'Coop. sociale cerca OSS', 'Operatore/trice socio-sanitario/a', 'OSS con conoscenza dell\'inglese']) {
      assert.ok(ids(text).includes('oss'), text);
    }
    for (const text of ['ADR obbligatorio', 'Attestato ADR', 'Requisiti\n- Patente CE\n- CQC\n- ADR']) assert.ok(ids(`Autista\n${text}`).includes('adr'), text);
    // Named beside the same words: colleagues, goods, courses, the employer
    for (const text of ['Infermiere/a\nRichiesta capacità di coordinare gli OSS', 'Impiegato/a\nRichiesta conoscenza della normativa ADR', 'Docente corsi OSS',
      'Segretario/a\nEnte che organizza corsi OSS cerca segretario/a', 'Impiegato/a\nAzienda di trasporti ADR cerca impiegato/a']) {
      assert.deepEqual(ids(text), [], text);
    }
    assert.deepEqual(requirementsOf('Alex Prova\nOSS in RSA dal 2019', true).map((a) => a.id), ['oss']);
  });

  it('finds nothing in a posting that asks nothing of the kind, and in no text', () => {
    assert.deepEqual(ids('Segretario/a per studio dentistico, ottimo uso del pc, inglese buono.'), []);
    assert.deepEqual(requirementsOf(null), []);
  });
});

describe('haveIt and missingBlocking (#265)', () => {
  it('lets a higher licence cover a lower one', () => {
    assert.equal(haveIt('patente-c', ['patente-ce']), true);
    assert.equal(haveIt('patente-b', ['patente-d']), true);
    assert.equal(haveIt('patente-ce', ['patente-c']), false);
  });

  it('takes either of two named together, and what is only welcome in other words too', () => {
    for (const has of ['oss', 'asa'] as const) assert.equal(missingBlocking('ASA/OSS per RSA', [has]), null, has);
    assert.equal(missingBlocking('ASA/OSS per RSA', ['patente-b']), 'asa');
    assert.equal(missingBlocking('Autista patente C/CE', ['patente-c']), null);
    for (const text of ['Il possesso della patente C sarà valutato positivamente', 'Patente B, meglio se con patente C', 'La patente C è titolo di preferenza']) {
      assert.equal(missingBlocking(text, ['patente-b']), null, text);
    }
    // ASA named elsewhere takes nothing from the OSS that is asked
    for (const text of ['OSS per RSA\nGradita anche la qualifica ASA', 'Assistente\nSi richiede la qualifica OSS. La qualifica ASA non basta.']) {
      assert.equal(missingBlocking(text, ['asa']), 'oss', text);
    }
  });

  it('still asks for the licence beside words on the experience, or on who is preferred', () => {
    for (const text of ['Richiesta patente C. Meglio se con esperienza.', 'Patente C e CQC (meglio se con esperienza)', 'Richiesta patente C. Esperienza non indispensabile.',
      'Patente C (esperienza nel ruolo valutata positivamente)', 'Patente C con preferenza per chi abita in zona', 'Richiesta patente C. Gradita la disponibilità ai turni.']) {
      assert.equal(missingBlocking(text, ['patente-b']), 'patente-c', text);
    }
  });

  it('names the first must-have the profile lacks, only when the profile said what it has', () => {
    const text = 'Autista con patente C e CQC. HACCP gradito.';
    assert.equal(missingBlocking(text, undefined), null);
    assert.equal(missingBlocking(text, []), 'patente-c');
    assert.equal(missingBlocking(text, ['patente-ce']), 'cqc');
    assert.equal(missingBlocking(text, ['patente-ce', 'cqc']), null);
    // HACCP can't block: a short course
    assert.equal(missingBlocking('HACCP obbligatorio', []), null);
    // Only welcome: never blocking
    assert.equal(missingBlocking('Gradita patente C', []), null);
  });
});
