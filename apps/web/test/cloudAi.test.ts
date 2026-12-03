import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dollars, keyError, modelName, modelOptions, ownerSaved, usageLine } from '../src/lib/cloudAi.ts';

// «Quale AI usa» in Profilo and «AI su internet» in Stato: the words and numbers shown. Invented keys only.

describe('the AI on the internet, as Profilo and Stato say it', () => {
  it('writes dollars as Italians do, and a tiny cost as such', () => {
    assert.equal(dollars(0.54), '0,54 $');
    assert.equal(dollars(20.2), '20,20 $');
    assert.equal(dollars(0), '0,00 $');
    assert.equal(dollars(0.001), 'meno di 0,01 $');
  });

  it('offers each model with what a month of scoring costs, the default first', () => {
    const options = modelOptions();
    assert.deepEqual(options.map((o) => o.id), ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
    assert.equal(options[0]!.label, 'Claude Opus 5.5: circa 20,23 $ al mese');
    assert.match(options[2]!.label, /^Claude Haiku 5\.5: circa 0,54 \$ al mese$/);
    assert.equal(modelName('claude-sonnet-5-5'), 'Claude Sonnet 5.5');
    assert.equal(modelName('claude-old-1'), 'claude-old-1');
  });

  it('checks a key as typed before Anthropic does', () => {
    assert.equal(keyError(`  sk-ant-api03-${'x'.repeat(30)}  `), null);
    assert.match(keyError('') ?? '', /Incolla la chiave/);
    assert.match(keyError('sk-proj-abc') ?? '', /sk-ant-/);
  });

  it('counts the requests this month and in all', () => {
    const none = { calls: 0, cost: 0 };
    assert.equal(usageLine(none, none), 'Ancora nessuna richiesta.');
    assert.equal(usageLine({ calls: 1, cost: 0.01 }, { calls: 1, cost: 0.01 }), 'Finora 1 richiesta, circa 0,01 $.');
    assert.equal(usageLine({ calls: 120, cost: 1.234 }, { calls: 300, cost: 3.1 }),
      'Questo mese 120 richieste, circa 1,23 $ (in tutto 300 richieste, circa 3,10 $).');
  });

  it('says when a profile that changed hands lost its key', () => {
    assert.equal(ownerSaved('Profilo Prova', false), 'Salvato.');
    assert.match(ownerSaved('Profilo Prova', true), /^Salvato\. Il profilo Profilo Prova usava l'AI su internet .*la chiave è cancellata/);
  });
});
