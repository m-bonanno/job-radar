import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { companyDomain, isNotCompanySite, siteAddresses, titleMatches } from '../src/site.ts';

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
    assert.equal(companyDomain('Gi Group SpA', 'CV a bergamo@gigroup.com'), 'gigroup.com');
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

describe('siteAddresses (#110)', () => {
  it('copies a street address with its postcode and town as written, without the province or what follows', () => {
    assert.deepEqual(siteAddresses('Bianchi srl - Via Roma, 12 - 35100 Borgonuovo (BN) - P.IVA 01234567890'), ['Via Roma, 12 - 35100 Borgonuovo']);
    assert.deepEqual(siteAddresses('Contatti Piazza della Libertà n. 7 – 37121 Borgonuovo. Tel 045 000000'), ['Piazza della Libertà n. 7 – 37121 Borgonuovo']);
    assert.deepEqual(siteAddresses('Località Fornaci 7, 37010 Altroborgo VR'), ['Località Fornaci 7, 37010 Altroborgo']);
  });
  it('reads a town of several words, and a footer one line per element', () => {
    assert.deepEqual(siteAddresses('Via XX Settembre 5 35010 San Giorgio in Bosco PD'), ['Via XX Settembre 5 35010 San Giorgio in Bosco']);
    assert.deepEqual(siteAddresses("Via Garibaldi 4\n42100 Reggio nell'Emilia\nTel 0522 000000"), ["Via Garibaldi 4, 42100 Reggio nell'Emilia"]);
  });
  it('puts an operating site before the legal seat, and repeats none', () => {
    const footer = 'Sede legale: Via Dante 3, 20121 Milano\nSede operativa: Viale dell\'Industria 21/B\n36100 Borgonuovo\nVia Dante 3, 20121 Milano';
    assert.deepEqual(siteAddresses(footer), ["Viale dell'Industria 21/B, 36100 Borgonuovo", 'Via Dante 3, 20121 Milano']);
  });
  it('finds nothing without a house number, a postcode or a town, nor in what is too long to be one', () => {
    assert.deepEqual(siteAddresses('Scrivici via email: info@esempio.it'), []);
    assert.deepEqual(siteAddresses('Via Roma, Borgonuovo'), []);
    assert.deepEqual(siteAddresses('Via Roma 12, Borgonuovo'), []);
    assert.deepEqual(siteAddresses('Via Roma 12, 35100 - Tel 049 000000'), []);
    assert.deepEqual(siteAddresses(`Via Roma 12${' ,'.repeat(100)} 35100 Borgonuovo`), []);
  });
});
