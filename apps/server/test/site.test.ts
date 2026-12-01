import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { companyDomain, titleMatches } from '../src/site.ts';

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
  const never = () => false;
  it('accepts the same name or one that starts with the other', () => {
    assert.ok(titleMatches('Gi Group', 'Gi Group Holding', never));
    assert.ok(titleMatches('Coop Centro Italia Soc. Coop.', 'Coop Centro Italia', never));
  });
  it('rejects a different page', () => {
    assert.ok(!titleMatches('Gi Group', 'Gilberto Gil', never));
    assert.ok(!titleMatches('Bar', 'Bar', never)); // too short to be sure
  });
});
