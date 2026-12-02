import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { companyDomain, isNotCompanySite, titleMatches } from '../src/site.ts';

describe('companyDomain', () => {
  it('takes the domain of the contact email when it matches the company', () => {
    assert.equal(companyDomain('Studio Bianchi srl', 'Inviare CV a selezione@studiobianchi.it entro maggio'), 'studiobianchi.it');
  });
  it('takes a link in the text, without www', () => {
    assert.equal(companyDomain('Acme Logistica', 'Scopri di più su https://www.acmelogistica.com/lavora-con-noi'), 'acmelogistica.com');
  });
  it('ignores mail providers, certified mail and job sites', () => {
    assert.equal(companyDomain('Bianchi', 'CV a bianchi.mario@gmail.com o bianchi@pec.it, annuncio su www.infojobs.it'), undefined);
  });
  it('matches a short name run together', () => {
    assert.equal(companyDomain('Gi Group SpA', 'CV a perugia@gigroup.com'), 'gigroup.com');
  });
  it('ignores a domain that only shares a generic word with the name', () => {
    assert.equal(companyDomain('Studio Rossi', 'scrivere a info@studioverdi.it'), undefined);
  });
});

describe('titleMatches', () => {
  it('accepts the same name or one that starts with the other', () => {
    assert.ok(titleMatches('Gi Group', 'Gi Group Holding'));
    assert.ok(titleMatches('Coop Centro Italia Soc. Coop.', 'Coop Centro Italia'));
    assert.ok(titleMatches('Brunello Cucinelli S.p.A.', 'Brunello Cucinelli'));
  });
  it('rejects a different page, and a longer name for a one-word company', () => {
    assert.ok(!titleMatches('Gi Group', 'Gilberto Gil'));
    assert.ok(!titleMatches('Atlas', 'Atlas Copco'));
    assert.ok(!titleMatches('Bar', 'Bar')); // too short to be sure
  });
});

describe('isNotCompanySite', () => {
  it('knows job sites and mail providers, not company sites', () => {
    assert.equal(isNotCompanySite('www.recruit.net'), true);
    assert.equal(isNotCompanySite('it.jobsora.com'), true);
    assert.equal(isNotCompanySite('www.simplyhired.it'), true);
    assert.equal(isNotCompanySite('www.barilla.com'), false);
    assert.equal(isNotCompanySite('www.pargroup.it'), false);
  });
});
