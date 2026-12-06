import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  cloudWhere, dollars, estimateNote, grantSaved, householdRemoveText, keyError, keyText, modelName, modelOptions, namesText,
  ownerChangeWarning, ownerSaved, PROVIDER_CHOICE, usageLine,
} from '../src/lib/cloudAi.ts';

// «Quale AI usa» in Profilo, «AI su internet» in Stato and Impostazioni: the words and numbers shown. Invented keys only.

describe('the AI on the internet, as Profilo and Stato say it', () => {
  it('writes dollars as Italians do, and a tiny cost as such', () => {
    assert.equal(dollars(0.54), '0,54 $');
    assert.equal(dollars(20.2), '20,20 $');
    assert.equal(dollars(0), '0,00 $');
    assert.equal(dollars(0.001), 'meno di 0,01 $');
  });

  it('offers each model with what a month of scoring costs, the default first', () => {
    const options = modelOptions('anthropic');
    assert.deepEqual(options.map((o) => o.id), ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']);
    assert.match(options[0]!.label, /^Claude Haiku 5\.5: circa 0,54 \$ al mese$/);
    assert.equal(options[2]!.label, 'Claude Opus 5.5: circa 20,23 $ al mese');
    assert.equal(modelName('claude-sonnet-5-5'), 'Claude Sonnet 5.5');
    assert.equal(modelName('claude-old-1'), 'claude-old-1');
  });

  it('checks a key as typed before Anthropic does', () => {
    assert.equal(keyError(`  sk-ant-api03-${'x'.repeat(30)}  `, 'anthropic'), null);
    assert.match(keyError('', 'anthropic') ?? '', /Incolla la chiave della tua API Anthropic/);
    assert.match(keyError('sk-proj-abc', 'anthropic') ?? '', /sk-ant-/);
  });

  it('offers DeepSeek apart, its two models with the off-peak price counted in the estimate (#187)', () => {
    const options = modelOptions('deepseek');
    assert.deepEqual(options.map((o) => o.id), ['deepseek-flash', 'deepseek-v4-pro']);
    // 60 postings a day for 30 days at the peak price would be 1,29 $: spread over the week's hours, 0,78 $
    assert.equal(options[0]!.label, 'DeepSeek V4.1 Flash: circa 0,78 $ al mese');
    assert.match(estimateNote('deepseek'), /DeepSeek costa la metà il pomeriggio, la sera e nel fine settimana/);
    assert.doesNotMatch(estimateNote('anthropic'), /metà/);
  });

  it('checks a DeepSeek key as typed, and never takes an Anthropic key for one', () => {
    assert.equal(keyError(`sk-${'a1'.repeat(16)}`, 'deepseek'), null);
    assert.match(keyError('', 'deepseek') ?? '', /Incolla la chiave della tua API DeepSeek/);
    assert.match(keyError(`sk-ant-api03-${'x'.repeat(30)}`, 'deepseek') ?? '', /Non sembra una chiave DeepSeek: inizia con «sk-»/);
    assert.match(keyError(`sk-${'a1'.repeat(16)}`, 'anthropic') ?? '', /sk-ant-/);
  });

  it('says plainly where the CV goes with each company', () => {
    assert.equal(cloudWhere('anthropic'), 'ad Anthropic');
    assert.equal(cloudWhere('deepseek'), 'a DeepSeek, su server in Cina');
    assert.match(PROVIDER_CHOICE.deepseek, /server in Cina/);
  });

  it('counts the requests this month and in all', () => {
    const none = { calls: 0, cost: 0 };
    assert.equal(usageLine(none, none), 'Ancora nessuna richiesta.');
    assert.equal(usageLine({ calls: 1, cost: 0.01 }, { calls: 1, cost: 0.01 }), 'Finora 1 richiesta, circa 0,01 $.');
    assert.equal(usageLine({ calls: 120, cost: 1.234 }, { calls: 300, cost: 3.1 }),
      'Questo mese 120 richieste, circa 1,23 $ (in tutto 300 richieste, circa 3,10 $).');
  });

  it('says when a profile that changed hands went back to the AI on this computer', () => {
    assert.equal(ownerSaved('Profilo Prova', undefined), 'Salvato.');
    assert.match(ownerSaved('Profilo Prova', 'own'), /^Salvato\. Il profilo Profilo Prova usava l'AI su internet .*la chiave è cancellata/);
    const household = ownerSaved('Profilo Prova', 'household');
    assert.match(household, /con la chiave di casa: ora valuta l'AI di questo computer/);
    assert.doesNotMatch(household, /cancellata/);
  });

  it('says whose key a profile uses', () => {
    assert.equal(keyText({ keyFrom: 'own', keyHint: '…Wxyz' }), 'con la chiave …Wxyz');
    assert.equal(keyText({ keyFrom: 'household', keyHint: '…Casa' }), 'con la chiave di casa (…Casa)');
  });
});

describe('the household\'s key, as Impostazioni says it', () => {
  it('names the profiles as Italians list them', () => {
    assert.equal(namesText([]), '');
    assert.equal(namesText(['Alex']), 'Alex');
    assert.equal(namesText(['Alex', 'Bea']), 'Alex e Bea');
    assert.equal(namesText(['Alex', 'Bea', 'Cris']), 'Alex, Bea e Cris');
  });

  it('asks before removing it, naming the profiles that go back to the AI on this computer', () => {
    assert.equal(householdRemoveText([], 'anthropic'), 'Rimuovere la chiave di casa per Claude? Viene cancellata da questo computer.');
    assert.match(householdRemoveText(['Alex Prova'], 'deepseek'), /^Rimuovere la chiave di casa per DeepSeek\?/);
    assert.match(householdRemoveText(['Alex Prova'], 'deepseek'), /e il profilo Alex Prova torna all'AI di questo computer\.$/);
    assert.match(householdRemoveText(['Alex Prova', 'Bea Prova'], 'anthropic'), /e i profili Alex Prova e Bea Prova tornano all'AI/);
  });

  it('warns before a profile changes hands, by whose key it uses (Persone)', () => {
    assert.match(ownerChangeWarning('Alex Prova', 'own'), /^Il profilo Alex Prova usa l'AI su internet con la chiave della persona/);
    assert.match(ownerChangeWarning('Alex Prova', 'own'), /la chiave viene cancellata/);
    assert.match(ownerChangeWarning('Alex Prova', 'household'), /chiave di casa: cambiando persona torna all'AI di questo computer/);
    assert.doesNotMatch(ownerChangeWarning('Alex Prova', 'household'), /cancellata/);
  });

  it('says what a profile may do once allowed, and what happens when the leave goes', () => {
    assert.match(grantSaved('Alex Prova', true, false), /ora può scegliere la chiave di casa, in Profilo/);
    assert.equal(grantSaved('Alex Prova', false, false), 'Il profilo Alex Prova non può più usare la chiave di casa.');
    assert.match(grantSaved('Alex Prova', false, true), /ora valuta l'AI di questo computer\.$/);
    // With a key for Claude and one for DeepSeek
    assert.match(grantSaved('Alex Prova', true, false, 2), /ora può scegliere le chiavi di casa/);
    assert.equal(grantSaved('Alex Prova', false, false, 2), 'Il profilo Alex Prova non può più usare le chiavi di casa.');
  });
});
