import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  balanceLine, cloudWhere, dollars, estimateNote, grantSaved, householdRemoveAsk, keyError, keyText, limitField, limitLine, limitNote,
  modelName, modelOptions, namesText, ownerChangeWarning, ownerSaved, PROVIDER_CHOICE, typedLimit, usageLine,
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
    assert.deepEqual(householdRemoveAsk([], 'anthropic'), { title: 'Togliere la chiave di casa per Claude?', text: 'Viene cancellata da questo computer.' });
    assert.equal(householdRemoveAsk(['Alex Prova'], 'deepseek').title, 'Togliere la chiave di casa per DeepSeek?');
    assert.match(householdRemoveAsk(['Alex Prova'], 'deepseek').text, /e il profilo Alex Prova torna all'AI di questo computer\.$/);
    assert.match(householdRemoveAsk(['Alex Prova', 'Bea Prova'], 'anthropic').text, /e i profili Alex Prova e Bea Prova tornano all'AI/);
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

describe('the monthly spending limit and DeepSeek\'s credit, as Profilo and Stato say them', () => {
  const own = { monthly: 5, from: 'own' as const, reached: false };

  it('says the limit: none, how much of it is spent, or reached with the day the AI starts again', () => {
    assert.equal(limitLine({ ...own, monthly: null }, 0), 'Nessun massimo di spesa al mese.');
    assert.equal(limitLine({ ...own, monthly: null, from: 'household' }, 0), 'Chi gestisce Job Radar non ha messo un massimo di spesa al mese.');
    assert.equal(limitLine(own, 1.2), 'Massimo 5,00 $ al mese: finora spesi 1,20 $.');
    assert.equal(limitLine({ ...own, from: 'household' }, 1.2), 'Massimo 5,00 $ al mese, messo da chi gestisce Job Radar: finora spesi 1,20 $.');
    assert.equal(limitLine({ ...own, reached: true }, 5.01, '2026-12-07'),
      "Raggiunto il massimo del mese: spesi 5,01 $ su 5,00 $. I nuovi annunci aspettano: l'AI riparte il 1° gennaio, o prima se alzi il massimo.");
    assert.match(limitLine({ ...own, from: 'household', reached: true }, 5, '2026-02-10'), /il 1° marzo, o prima se chi gestisce Job Radar alza il massimo/);
  });

  it('reads a limit as typed, with a comma or a dot; empty is none', () => {
    assert.equal(typedLimit('5'), 5);
    assert.equal(typedLimit(' 7,50 '), 7.5);
    assert.equal(typedLimit('7.5 $'), 7.5);
    assert.equal(typedLimit(''), null);
    for (const bad of ['0', '-3', '1001', 'cinque', '7,555', '1.000,00']) assert.equal(typedLimit(bad), undefined, bad);
    assert.equal(limitField(7.5), '7,50');
    assert.equal(limitField(1000), '1000,00');
    assert.equal(limitField(null), '');
  });

  it('says DeepSeek\'s credit, and when it is low or finished', () => {
    const checkedAt = '2026-12-07T10:00:00Z';
    assert.equal(balanceLine({ available: true, amounts: [{ currency: 'USD', total: 4.2 }], low: false, checkedAt }), 'Credito DeepSeek: 4,20 $.');
    assert.match(balanceLine({ available: true, amounts: [{ currency: 'CNY', total: 3.5 }], low: true, checkedAt }), /3,50 yuan\. Sta per finire/);
    assert.match(balanceLine({ available: false, amounts: [], low: true, checkedAt }), /^Credito DeepSeek finito \(nessun credito\)/);
  });

  it('says that the count is Job Radar\'s, and the cap each company has', () => {
    assert.match(limitNote('anthropic'), /console di Anthropic/);
    assert.match(limitNote('deepseek'), /si paga in anticipo/);
  });
});
