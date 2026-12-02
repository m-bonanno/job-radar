import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

// The database and the profiles on a scratch folder: never the real ones
process.env.DATA_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
process.env.PRIVATE_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
const { needsLookup } = await import('../src/workplace.ts');
const { siteTriedLately } = await import('../src/company.ts');

const row = (r: Partial<Parameters<typeof needsLookup>[0]> = {}) => ({
  title: 'Segretario/a', location: 'Rho (MI)', company: 'Rossi srl', company_key: 'rossi|rho', work_lat: null,
  posting_checked_at: '2026-12-01T10:00:00Z', company_checked_at: null, ...r,
});

describe('the background workplace loop', () => {
  it('looks up the posting once and the employer once', () => {
    assert.equal(needsLookup(row({ posting_checked_at: null })), true);
    assert.equal(needsLookup(row()), true);
    assert.equal(needsLookup(row({ company_checked_at: '2026-12-01T10:00:00Z' })), false);
  });

  it('has nothing to look up for remote work, nor where the user typed the address', () => {
    assert.equal(needsLookup(row({ location: 'Da remoto', posting_checked_at: null })), false);
    assert.equal(needsLookup(row({ title: 'Segretario/a full remote', posting_checked_at: null })), false);
    assert.equal(needsLookup(row({ work_lat: 45.5, posting_checked_at: null })), false);
  });

  it('never waits for an employer without a name, or a staffing agency, to be on the map', () => {
    assert.equal(needsLookup(row({ company_key: null })), false);
    assert.equal(needsLookup(row({ company: 'Adecco Italia' })), false);
    assert.equal(needsLookup(row({ company: null, company_key: null })), false);
  });
});

describe("the employer's website", () => {
  it('is not read again for a while after it could not be read', () => {
    const now = Date.parse('2026-12-02T10:00:00Z');
    const info = { checkedAt: '2026-11-20T10:00:00Z', siteTried: { domain: 'rossi.it', at: '2026-11-25T10:00:00Z' } };
    assert.equal(siteTriedLately(info, 'rossi.it', now), true);
    assert.equal(siteTriedLately(info, 'rossi-srl.it', now), false);
    assert.equal(siteTriedLately(info, 'rossi.it', Date.parse('2027-01-30T10:00:00Z')), false);
    assert.equal(siteTriedLately({ checkedAt: info.checkedAt }, 'rossi.it', now), false);
  });
});
