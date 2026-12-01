import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fullTextFrom } from '../src/fulltext.ts';

const posting = 'Studio Ferri cerca una figura di segreteria per accoglienza pazienti e agenda. ' + 'Mansioni e requisiti. '.repeat(60)
  + 'Requisito: patente B e auto propria.';

describe('fullTextFrom', () => {
  it('takes the posting from its page when the source gave only its beginning', () => {
    const page = `Menu Chi siamo Lavora con noi\n${posting}\nAltre offerte`;
    const full = fullTextFrom('jooble', `${posting.slice(0, 275)}…`, page);
    assert.ok(full?.startsWith('Studio Ferri cerca'));
    assert.match(full!, /patente B/);
  });
  it('ignores a page that is not the posting, or not longer than the excerpt', () => {
    assert.equal(fullTextFrom('jooble', posting.slice(0, 275), 'Accedi per vedere le offerte di lavoro.'), null);
    assert.equal(fullTextFrom('jooble', posting.slice(0, 275), posting.slice(0, 300)), null);
  });
  it('does nothing for postings that are already complete', () => {
    assert.equal(fullTextFrom('manual', posting.slice(0, 275), posting), null);
  });
});
