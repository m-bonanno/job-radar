import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Match } from '../../../shared/types.ts';
import { ownHits, SEARCH_LISTS, searchLabel, searchWords } from '../src/lib/search.ts';
import { match } from './fixtures.ts';

const NOW = Date.now();
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
const found = (list: Match[], words: string) => Object.fromEntries(
  ownHits(list, searchWords(words), NOW).filter((g) => g.total > 0).map((g) => [g.id, g.list.map((m) => m.jobId)]),
);

describe('the search over every list (#336)', () => {
  it('looks in the title, who publishes, who hires and the place, not in the text of the posting', () => {
    const list = [match({
      jobId: 'a', title: 'Contabile', company: 'Agenzia Orizzonti', employer: 'Ferramenta Colombo', employerAbout: 'ingrosso di utensili',
      location: 'Dalmine', description: 'Serve la patente' } as Partial<Match>)];
    for (const words of ['contab', 'ORIZZONTI', ' colombo ', 'utensili', 'dalm']) assert.deepEqual(found(list, words), { inbox: ['a'] }, words);
    assert.deepEqual(found(list, 'patente'), {});
  });

  it('finds what «Da vedere» hides: a low score, one that looks unreliable', () => {
    const list = [match({ jobId: 'low', score: 10 }), match({ jobId: 'odd', trust: 10 })];
    assert.deepEqual(found(list, 'segretario'), { inbox: ['low', 'odd'] });
  });

  it('puts each posting in its list, the newest first; one that went to the archive is the server\'s to find', () => {
    const list = [
      match({ jobId: 'old', postedAt: daysAgo(9) }), match({ jobId: 'new', postedAt: daysAgo(1) }),
      match({ jobId: 'kept', userState: 'saved' }), match({ jobId: 'sent', userState: 'applied' }),
      match({ jobId: 'gone', firstSeenAt: daysAgo(30) }), match({ jobId: 'no', userState: 'hidden' }),
    ];
    assert.deepEqual(ownHits(list, 'rossi', NOW).map((g) => g.id), ['inbox', 'saved', 'applied']);
    assert.deepEqual(found(list, 'rossi'), { inbox: ['new', 'old'], saved: ['kept'], applied: ['sent'] });
  });

  it('says where each list is, the archive\'s after the others', () => {
    assert.deepEqual(SEARCH_LISTS.map(searchLabel), ['Da vedere', 'Salvati', 'Candidature', 'Archivio · Nascosti da te',
      'Archivio · Scaduti', 'Archivio · Più vecchi di 21 giorni', 'Archivio · Esclusi dal profilo']);
  });

  it('waits for two characters', () => {
    for (const typed of ['', ' ', 'r', ' r ']) assert.equal(searchWords(typed), '');
    assert.equal(searchWords(' Rh'), 'rh');
    assert.deepEqual(found([match({})], 'r'), {});
  });
});
