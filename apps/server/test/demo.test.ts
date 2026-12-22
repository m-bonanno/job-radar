import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { scoreLevel, trustLevelOf } from '../../../shared/rules.ts';
import { ITEMS, PROFILE } from '../eval/dataset.ts';
import { scrubNotes } from '../src/judge.ts';
import type { Score } from '../src/types.ts';

// The demo's answers (demo/scores.json) are written by hand, and visitors judge the AI by them: they keep the rules
// the prompt gives it (scorer.ts) and what the eval expects of the same postings

const scores = JSON.parse(readFileSync(new URL('../demo/scores.json', import.meta.url), 'utf8')) as Record<string, Score>;

describe('the demo\'s answers', () => {
  for (const [id, s] of Object.entries(scores)) {
    it(id, () => {
      const item = ITEMS.find((i) => i.id === id);
      assert.ok(item, 'a posting of the eval');
      assert.ok(item.band.includes(scoreLevel(s.score)), `score ${s.score}`);
      assert.ok(item.trust.includes(trustLevelOf(s)), `trust ${s.trust}`);
      if (item.roles) assert.ok(item.roles.includes(s.roles[0]!), `role ${s.roles[0]}`);
      // Nothing the app would take out of a real answer («il candidato», «non è su OpenStreetMap», …)
      assert.deepEqual(scrubNotes(s, PROFILE.name), s);
      // Shown with a green tick: only what speaks for the job
      for (const t of s.reasons) assert.doesNotMatch(t, /\b(?:non|manca\w*|mentre|troppo|incompatibil\w*|bloc\w*)\b/i);
      for (const t of [...s.reasons, ...s.redFlags, ...s.trustNotes]) {
        assert.doesNotMatch(t, /\b(?:retail|track|bando|candidat[oa]|impiegato di)\b/i);
        for (const re of item.mustNot ?? []) assert.doesNotMatch(t, re);
      }
    });
  }
});
