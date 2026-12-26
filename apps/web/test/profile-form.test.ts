import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { DEFAULT_COMMUTE } from '../../../shared/rules.ts';
import { EXCLUDE_GROUPS, EXCLUDE_PRESETS } from '../../../shared/suggestions.ts';
import type { Profile } from '../../../shared/types.ts';
import {
  barFocusAfter, channelInUse, commuteSummary, coveredBy, draftProblems, followSaved, languageLabel, languagesSkipped, readNumber, relearnOptions,
  SAVES_NOW, saveBarRows, savedShownFor, savedText, scoreChoiceOf, scoreWords, scoringChanged,
} from '../src/lib/profileForm.ts';
import type { ProfileTab } from '../src/lib/profileTabs.ts';
import { field, folded, group, menu, tick } from './render.ts';

// Profilo's form after the audit (#248, lib/profileForm.ts): the bar that says it saved and asks what a save raises,
// one way of saving per card, the search town that can change, and plain words for the choices. Invented data only.
register('./tsx-loader.ts', import.meta.url);

const profile = (p: Partial<Profile> = {}): Profile => ({
  id: 'p1', name: 'Alex Prova',
  location: { label: 'Paese', searchWhere: 'Paese', radiusKm: 20, allowedPlaces: ['Paese'], allowRemote: false },
  tracks: [{ id: 'lavoro-1', label: 'Ufficio', priority: 1, queries: ['impiegato/a'] }],
  hours: [], shiftsOk: false, exclude: { keywords: ['provvigion*'] }, languages: '', notes: 'Note di prova',
  cvFiles: [], notify: { telegram: false, minScore: 75 }, ...p,
}) as Profile;

async function renderView(tab: ProfileTab, p: Partial<Profile> = {}, manage = true) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('./markup.ts');
  const { ProfileView } = await import('../src/profile/ProfileView.tsx');
  const none = () => undefined;
  return load(renderToStaticMarkup(createElement(ProfileView, {
    profile: profile(p), telegramConfigured: false, telegramToken: false, seenPlaces: [], exclusionCounts: {}, languageExclusions: {}, goodTitles: [],
    onSaved: none, onDeleted: none, go: none, tasteVersion: 0, manage, tab, onTab: none,
  })));
}

describe('the bar at the bottom of Profilo', () => {
  it('shows the edits alone while there are some, else «Salvato», the questions and their answer', () => {
    assert.deepEqual(saveBarRows({ dirty: true, saved: true, askRescore: true }), ['edits']);
    assert.deepEqual(saveBarRows({ dirty: false }), [], 'nothing to say: no bar');
    assert.deepEqual(saveBarRows({ dirty: false, saved: true }), ['saved']);
    assert.deepEqual(saveBarRows({ dirty: false, saved: true, askSendBest: true, askRescore: true }), ['saved', 'send-best', 'rescore']);
    assert.deepEqual(saveBarRows({ dirty: false, askRescore: true, result: true }), ['rescore', 'result']);
  });

  it('says «Salvato» for about 4 seconds, longer when it has more to read', () => {
    assert.equal(savedText(false), 'Salvato.');
    assert.equal(savedText(true, [null, '']), 'Salvato. Nuova ricerca avviata.');
    const long = savedText(true, ['Casa (in «Dove»): Indirizzo non trovato: controlla il CAP.', 'LinkedIn: in pausa fino alle 15:00.']);
    assert.match(long, /^Salvato\. Nuova ricerca avviata\. Casa/);
    assert.equal(savedShownFor('Salvato.'), 4000);
    assert.ok(savedShownFor(long) > 4000 && savedShownFor(long) <= 12_000);
  });

  it('keeps «Salva» from sending what the server would refuse, saying where to fix it', () => {
    assert.deepEqual(draftProblems(profile()), []);
    assert.deepEqual(draftProblems(profile({ name: ' ' })), ['Scrivi il nome di chi cerca lavoro (in «Chi sei»).']);
    const noTown = profile({ location: { ...profile().location, searchWhere: '' } });
    assert.deepEqual(draftProblems(noTown), ['Scrivi la città o il paese dove cercare lavoro (in «Dove»).']);
  });

  it('asks to score the postings again after a change the AI reads, never after a rename', () => {
    const saved = profile();
    assert.equal(scoringChanged(saved, { ...saved, name: 'Alex' }), false);
    assert.equal(scoringChanged(saved, { ...saved, notify: { ...saved.notify, minScore: 50 } }), false);
    assert.equal(scoringChanged(saved, { ...saved, notes: 'Altro' }), true);
    assert.equal(scoringChanged(saved, { ...saved, location: { ...saved.location, label: 'Altro paese' } }), true);
  });

  it('keeps the focus in the bar while it is there, and gives it to the open tab when the bar goes', () => {
    const at = { asked: false, wasInBar: true, lost: true };
    assert.equal(barFocusAfter({ ...at, barThere: true }), 'bar', '«Non ora» took its button away');
    assert.equal(barFocusAfter({ ...at, barThere: false }), 'tab', '«✓ Salvato» over, the bar gone with the focus');
    assert.equal(barFocusAfter({ ...at, wasInBar: false, asked: true, barThere: true }), 'bar', '«Salva» asked for it');
    assert.equal(barFocusAfter({ ...at, lost: false, barThere: false }), null, 'the focus went elsewhere meanwhile');
    assert.equal(barFocusAfter({ ...at, wasInBar: false, barThere: false }), null, 'it was never in the bar');
  });
});

describe('a profile saved from another page while this one is open', () => {
  it('comes into the form, all but what was edited here', () => {
    const before = profile({ minNetMonthly: 1100 });
    // Meanwhile, on the phone: a word to exclude, a CV, a chat
    const now = profile({ exclude: { keywords: ['provvigion*', 'call center'] }, cvFiles: ['cv/p1/CV.pdf'], notify: { telegram: true, chatId: '12345', minScore: 75 } });
    assert.deepEqual(followSaved(before, before, now), now, 'nothing typed: nothing to save');
    const typed = { ...before, minNetMonthly: 1200, notify: { ...before.notify, minScore: 60 } };
    assert.deepEqual(followSaved(typed, before, now), { ...now, minNetMonthly: 1200, notify: { ...now.notify, minScore: 60 } });
  });
});

describe('what is typed while a save is on its way', () => {
  it('stays, and the rest is as the server saved it: the next «Salva» puts nothing old back', () => {
    const sent = profile({ location: { ...profile().location, searchWhere: 'Borgo' } });
    // The new town became an accepted zone and the area's name
    const saved = profile({ location: { ...sent.location, label: 'Borgo', allowedPlaces: ['Paese', 'Borgo'] } });
    assert.deepEqual(followSaved(sent, sent, saved), saved, 'nothing typed');
    assert.deepEqual(followSaved({ ...sent, notes: 'Niente domenica' }, sent, saved), { ...saved, notes: 'Niente domenica' });
  });
});

describe('a number with its limits', () => {
  it('is read as people write it, and brought inside its limits', () => {
    const km = { min: 5, max: 80 }, pay = { min: 100, max: 10_000 }, pass = { min: 0, max: 500 };
    assert.deepEqual(['30', '12', '3', '100', ' ', '0'].map((t) => readNumber(t, km)), [30, 12, 5, 80, undefined, undefined]);
    assert.deepEqual(['1.200', '1,200', '1500', '1.200,50', '50'].map((t) => readNumber(t, pay)), [1200, 1200, 1500, 1201, 100]);
    assert.deepEqual(['1200 e', 'x'].map((t) => readNumber(t, pay)), [null, null], 'a word near it takes nothing away');
    assert.deepEqual(['35,50', '35.50', '0'].map((t) => readNumber(t, pass)), [36, 36, 0]);
  });

  it('is not in a browser\'s number field, which reads «1.200» as 1,2', async () => {
    const $ = await renderView('dove', { travel: { modes: ['bus'] }, minNetMonthly: 1200 });
    for (const label of ['Quanto lontano da Paese', 'Abbonamento del bus o del treno', 'Netto minimo al mese (facoltativo)']) {
      assert.notEqual(field($, label).input.attr('type'), 'number', label);
    }
  });
});

describe('one way of saving per card', () => {
  it('says so on the cards that save as they change, and on no other', async () => {
    const $ = await renderView('cerca');
    for (const id of ['curriculum', 'gusti', 'avanzate']) assert.ok($(`#${id}`).text().includes(SAVES_NOW), id);
    for (const id of ['cerca', 'escludi', 'dove', 'zone', 'spostamenti', 'persona', 'avvisi']) {
      assert.ok(!$(`#${id}`).text().includes(SAVES_NOW), id);
    }
  });

  it('turns «Aggiorna i punteggi dopo N voti» into «Impara dai tuoi voti», a choice that saves at once', async () => {
    assert.deepEqual(relearnOptions(10).map((o) => o.label), ['Mai', 'Ogni 5 voti', 'Ogni 10 voti (consigliato)', 'Ogni 20 voti']);
    assert.deepEqual(relearnOptions(15).map((o) => o.value), [0, 5, 10, 15, 20], 'a number from before stays');
    assert.equal(relearnOptions(1).find((o) => o.value === 1)?.label, 'A ogni voto');
    const $ = await renderView('ai', { relearnEvery: 0 });
    assert.equal(menu($, 'Impara dai tuoi voti').chosen, 'Mai');
    assert.equal($('#gusti input[type=number]').length, 0);
  });
});

describe('«Dove» (#248)', () => {
  it('is three cards: the home, the zones of work around the search town, how one gets there', async () => {
    const $ = await renderView('dove');
    const cards = $('[data-tab="dove"] .section').toArray();
    assert.deepEqual(cards.map((c) => $(c).find('h2').text()), ['Casa', 'Zone di lavoro', 'Come ti sposti']);
  });

  it('shows the search town, to change, then the radius from it, then the zones', async () => {
    const $ = await renderView('dove');
    const zone = $('#zone');
    const town = field($, 'Città o paese dove cercare lavoro', '#zone').input;
    assert.equal(town.attr('autocomplete'), 'address-level2');
    assert.equal(town.attr('value'), 'Paese');
    const radius = field($, 'Quanto lontano da Paese', '#zone').input;
    assert.equal(radius.attr('value'), '20');
    assert.equal(radius.next().text(), 'km');
    // Town, radius, zones: in this order
    const order = zone.find('input, fieldset').toArray();
    assert.ok(order.indexOf(town[0]!) < order.indexOf(radius[0]!));
    assert.ok(order.indexOf(radius[0]!) < order.indexOf(group($, 'Altre zone accettate', '#zone')[0]!));
    // No excluded zone yet: a button instead of a field
    assert.ok(zone.find('button').toArray().some((b) => $(b).text() === 'Escludi una zona'));
    assert.equal(group($, 'Zone da escludere').length, 0);
  });

  it('keeps the excluded zones in view once there are some', async () => {
    const $ = await renderView('dove', { location: { ...profile().location, blockedPlaces: ['Borgo'] } });
    assert.equal(group($, 'Zone da escludere', '#zone').find('li').text(), 'Borgo');
    assert.equal($('#zone button').toArray().some((b) => $(b).text() === 'Escludi una zona'), false);
  });

  it('sums up the hours for the bus instead of eight time fields, until «Cambia»', async () => {
    assert.deepEqual(commuteSummary(DEFAULT_COMMUTE), [
      'Lunedì–venerdì: tempo pieno 9:00–18:00, part-time 9:00–13:00.',
      'Sabato e domenica: gli stessi orari.',
      'Orari degli autobus: periodo di scuola.',
    ]);
    const weekend = { ...DEFAULT_COMMUTE, day: 'weekday-holiday' as const, weekend: { ...DEFAULT_COMMUTE.weekend, fullTime: { start: '10:00', end: '19:00' } } };
    assert.deepEqual(commuteSummary(weekend).slice(1), [
      'Sabato e domenica: tempo pieno 10:00–19:00, part-time 9:00–13:00.',
      'Orari degli autobus: estate e vacanze di scuola.',
    ]);
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('./markup.ts');
    const { CommuteSettings } = await import('../src/profile/CommuteSettings.tsx');
    const $ = load(renderToStaticMarkup(createElement(CommuteSettings, { commute: DEFAULT_COMMUTE, onChange: () => undefined })));
    assert.equal($('input[type=time]').length, 0);
    assert.equal($('li').length, 3);
    assert.equal($('button').text(), 'Cambia');
  });
});

describe('«Chi sei» (#248)', () => {
  it('names the person with a hint, says «Prendi la NASpI», and folds the delete at the bottom without a path', async () => {
    const $ = await renderView('chi-sei', {}, false);
    const name = field($, 'Nome di chi cerca lavoro', '#persona');
    assert.equal(name.input.attr('autocomplete'), 'given-name');
    assert.equal(name.hint, "Basta il nome: l'AI lo usa nelle spiegazioni.");
    assert.match($('#persona').text(), /Prendi la NASpI \(indennità di disoccupazione\)/);
    const del = $('[data-tab="chi-sei"] > div').children().last();
    assert.equal(del.attr('id'), 'elimina');
    assert.equal(folded($, 'Elimina il profilo', '#elimina').button.attr('aria-expanded'), 'false');
    assert.doesNotMatch(del.text(), /private|\.deleted/);
    assert.match(del.text(), /chiedi a chi gestisce Job Radar/);
    // «+ Nuovo profilo» is in the header, next to the profile's name (App.tsx), not in this profile's form
    assert.doesNotMatch($.text(), /Nuovo profilo/);
  });

  it('calls removing a CV «Togli», like everywhere else', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('./markup.ts');
    const { CvFiles } = await import('../src/profile/CvFiles.tsx');
    const $ = load(renderToStaticMarkup(createElement(CvFiles, { profile: profile({ cvFiles: ['cv/p1/cv-prova.pdf'] }), onChange: () => undefined })));
    assert.equal($('li button').attr('aria-label'), 'Togli cv-prova.pdf');
    assert.equal($('li button').text(), 'Togli');
  });
});

describe('«Cosa cerchi» (#248)', () => {
  it('says what «Preferito» does in view, and what leaving «Turni e weekend» unticked means', async () => {
    const $ = await renderView('cerca');
    const star = $('#cerca button[aria-pressed]').first();
    assert.equal(star.text(), 'Preferito');
    assert.equal(star.attr('title'), undefined);
    assert.match($(`#${star.attr('aria-describedby')}`).text(), /qualche punto in più/);
    assert.match($('#cerca').text(), /Se non lo spunti, i turni non vengono scartati/);
  });

  it('groups the common words to exclude in four short lists, each word in one', () => {
    assert.deepEqual(EXCLUDE_GROUPS.map((g) => g.title), ['Vendita e provvigioni', 'Soldi a carico tuo', 'Contratti e requisiti', 'Orari e altro']);
    const words = EXCLUDE_PRESETS.map((p) => p.word);
    assert.equal(new Set(words).size, words.length);
    assert.equal(words.length, 15);
  });

  it('says a narrower word is already covered by a broader one ticked, instead of offering it twice', async () => {
    const narrow = EXCLUDE_PRESETS.find((p) => p.word === 'solo provvigioni')!;
    assert.equal(coveredBy(narrow, ['provvigion*']), 'provvigion…');
    assert.equal(coveredBy(narrow, ['provvigion*', 'solo provvigioni']), undefined, 'ticked too: it can be taken away');
    assert.equal(coveredBy(narrow, []), undefined);
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('./markup.ts');
    const { ExcludeWords } = await import('../src/profile/ExcludeWords.tsx');
    const $ = load(renderToStaticMarkup(createElement(ExcludeWords, { words: ['provvigion*'], counts: {}, onChange: () => undefined })));
    for (const g of EXCLUDE_GROUPS) assert.equal(group($, g.title).length, 1, g.title);
    // Its name is the word alone: the explanation is its description, not said twice
    const word = tick($, 'solo provvigioni');
    assert.equal(word.box.attr('aria-disabled'), 'true');
    assert.match(word.text, /Già scartati da «provvigion…»/);
    // The «*» is taught where words are typed, not to everyone at the top
    assert.match(group($, 'Altre parole').text(), /^Altre paroleCon \* alla fine vale ogni finale/);
  });
});

describe('«Lingua degli annunci» (#260)', () => {
  it('leaves out the languages unticked, in their own order, and none by default', () => {
    assert.deepEqual(languagesSkipped([], 'de', false), ['de']);
    assert.deepEqual(languagesSkipped(['de'], 'en', false), ['en', 'de']);
    assert.deepEqual(languagesSkipped(['en', 'de'], 'en', true), ['de']);
    assert.deepEqual(languagesSkipped(['de'], 'de', true), []);
    assert.equal(languageLabel('fr'), 'Francese');
  });

  it('shows every language ticked at first, Italian always, and what an unticked one has discarded', async () => {
    let $ = await renderView('cerca');
    assert.ok(['Italiano', 'Inglese', 'Tedesco', 'Francese', 'Spagnolo'].every((l) => tick($, l, '#escludi').on));
    assert.equal(tick($, 'Italiano', '#escludi').box.attr('aria-disabled'), 'true');
    $ = await renderView('cerca', { exclude: { keywords: [], languages: ['de'] } });
    assert.ok(!tick($, 'Tedesco', '#escludi').on);
    assert.ok(tick($, 'Inglese', '#escludi').on);
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('./markup.ts');
    const { PostingLanguages } = await import('../src/profile/PostingLanguages.tsx');
    const html = load(renderToStaticMarkup(createElement(PostingLanguages, { skipped: ['de'], counts: { de: 3, en: 2 }, onChange: () => undefined })));
    assert.deepEqual(html.text().match(/ha scartato \d+ annunci/g), ['ha scartato 3 annunci'], 'only an unticked language counts what it left out');
    assert.equal(tick(html, 'Tedesco · ha scartato 3 annunci').box.length, 1);
  });
});

describe('the threshold for Telegram, in the cards\' words', () => {
  it('reads a saved score as one of the choices, and a score picked by hand with its word', () => {
    assert.equal(scoreChoiceOf(75), 'great');
    assert.equal(scoreChoiceOf(50), 'ok');
    assert.equal(scoreChoiceOf(70), 'custom');
    assert.equal(scoreWords(70), 'da 70 · Adatto');
    assert.equal(scoreWords(80), 'da 80 · Molto adatto');
    assert.equal(scoreWords(45), 'da 45 · Poco adatto');
  });

  it('opens the channel\'s part when a channel is in use, not for a private chat or right after unlinking it', () => {
    assert.equal(channelInUse('-1001234567890', false), true, 'its own channel');
    assert.equal(channelInUse('@canale_prova', false), true);
    assert.equal(channelInUse(undefined, true), true, 'the one of Impostazioni');
    assert.equal(channelInUse('123456789', true), false, 'a private chat with the bot');
    assert.equal(channelInUse(undefined, false), false, 'unlinked, no channel in Impostazioni');
  });
});
