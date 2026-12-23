import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { formOf, hashOf, pageOf, tabFromHash } from '../src/lib/nav.ts';
import { homeSaveNote } from '../src/lib/firstSteps.ts';
import {
  editedTabs, FIRST_PROFILE_TAB, PROFILE_TABS, profileHash, profileIndex, profileTabAfter, profileTabFromHash, profileTabOf,
  type ProfileTab,
} from '../src/lib/profileTabs.ts';
import type { Profile } from '../../../shared/types.ts';

// Profilo's index and its parts (lib/profileTabs.ts, components/PageIndex.tsx): how each part is going, every card in one
// part, links that open the right one, and one form under all of them, rendered to HTML (tsx-loader.ts). Invented data only.
register('./tsx-loader.ts', import.meta.url);

const profile = (p: Partial<Profile> = {}): Profile => ({
  id: 'p1', name: 'Alex Prova',
  location: { label: 'Paese', searchWhere: 'Paese', radiusKm: 20, allowedPlaces: ['Paese'], allowRemote: false },
  tracks: [{ id: 'lavoro-1', label: 'Ufficio', priority: 1, queries: ['impiegato/a'] }],
  hours: [], shiftsOk: false, exclude: { keywords: ['provvigion*'] }, languages: '', notes: 'Note di prova',
  cvFiles: [], notify: { telegram: false, minScore: 60 }, ...p,
}) as Profile;

/** The page as it is on a wide screen, or on a phone: the index and a part one at a time */
async function render(tab?: ProfileTab, wide = true, saved = profile()) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { ProfileView } = await import('../src/profile/ProfileView.tsx');
  const none = () => undefined;
  return load(renderToStaticMarkup(createElement(ProfileView, {
    profile: saved, telegramConfigured: false, telegramToken: false, seenPlaces: [], exclusionCounts: {}, languageExclusions: {}, goodTitles: [],
    onSaved: none, onDeleted: none, go: none, tasteVersion: 0, manage: true, tab, onTab: none, wide,
  })));
}

describe('the parts of Profilo', () => {
  it('put every card of the profile in exactly one of them', async () => {
    const parts = PROFILE_TABS.flatMap((t) => t.parts);
    assert.equal(new Set(parts).size, parts.length, 'a card in two parts');
    const $ = await render(FIRST_PROFILE_TAB);
    const cards = $('.profile .section').toArray();
    assert.equal(cards.length, parts.length);
    for (const c of cards) assert.equal($(c).parents('.profile-panel').length, 1, $(c).find('h2').first().text());
    for (const t of PROFILE_TABS) {
      for (const part of t.parts) assert.equal($(`#${part}`).closest('.profile-panel').attr('data-tab'), t.id, part);
    }
  });

  it('keep the whole form under the index: every part mounted with its fields, only the chosen one shown', async () => {
    const $ = await render('ai');
    const panels = $('.profile-panel');
    assert.deepEqual(panels.toArray().map((p) => $(p).attr('data-tab')), PROFILE_TABS.map((t) => t.id));
    assert.deepEqual(panels.not('[hidden]').toArray().map((p) => $(p).attr('data-tab')), ['ai']);
    // What was typed in another part is still there (one draft, the fields not unmounted)
    assert.equal($('[data-tab="cerca"] textarea').text(), 'Note di prova');
    assert.equal($('[data-tab="cerca"] .track-label input').attr('value'), 'Ufficio');
    assert.equal($('[data-tab="chi-sei"] input[aria-label="Anno di nascita"]').length, 1);
    assert.equal($('[data-tab="chi-sei"] #persona input[autocomplete="given-name"]').attr('value'), 'Alex Prova');
    // No edits, nothing just saved: no bar at the bottom (it shows on every part when there is something to say)
    assert.equal($('.savebar').length, 0);
  });
});

describe('the index of Profilo', () => {
  it('stands beside the part on a wide screen, the first one until another is chosen', async () => {
    const $ = await render();
    const links = $('nav.manage-index[aria-label="Profilo"] a').toArray();
    assert.deepEqual(links.map((l) => $(l).attr('href')), PROFILE_TABS.map((t) => `#profilo/${t.id}`));
    assert.deepEqual(links.filter((l) => $(l).attr('aria-current')).map((l) => $(l).attr('data-subject')), ['cerca']);
    assert.equal($('.profile-panel:not([hidden])').attr('data-tab'), 'cerca');
    assert.equal($('.manage-back').length, 0);
    // What is missing is told before opening anything
    assert.match($('[data-subject="chi-sei"]').text(), /^Chi sei\s*Manca il CV$/);
  });

  it('comes first on a phone, then one part at a time with the way back; what is typed stays in the hidden ones', async () => {
    const index = await render(undefined, false);
    assert.equal(index('nav.manage-index a').length, PROFILE_TABS.length);
    assert.equal(index('.manage-index [aria-current], .manage-back, .profile-panel:not([hidden])').length, 0);
    assert.equal(index('[data-tab="cerca"] textarea').text(), 'Note di prova');
    const part = await render('dove', false);
    assert.equal(part('nav.manage-index').length, 0);
    assert.equal(part('.manage-back').attr('href'), '#profilo');
    assert.equal(part('.manage-back').text(), 'Profilo');
    assert.deepEqual(part('.profile-panel:not([hidden])').toArray().map((p) => part(p).attr('data-tab')), ['dove']);
  });
});

describe('how each part is going', () => {
  const home = { address: 'Via Prova 1, Paese', lat: 45, lon: 9 };
  const lines = (saved: Profile, more: Partial<Parameters<typeof profileIndex>[1]> = {}) =>
    Object.fromEntries(profileIndex(saved, { edited: [], cloud: false, noAi: false, telegram: true, ...more })
      .map((e) => [e.id, e.line ? `${e.line.tone}: ${e.line.text}` : null]));

  it('is green for what is in place, and only told for what is optional or a choice', () => {
    assert.deepEqual(lines(profile({ home, cvFiles: ['cv.pdf'], notify: { telegram: true, minScore: 60 } })), {
      cerca: 'good: 1 ricerca', escludi: ': 1 parola', dove: 'good: Paese, entro 20 km', 'chi-sei': 'good: CV caricato',
      avvisi: 'good: Su Telegram', ai: ": L'AI di questo computer",
    });
    assert.deepEqual(lines(profile({ exclude: { keywords: [] } })), {
      cerca: 'good: 1 ricerca', escludi: ': Nessuna parola', dove: ": Manca l'indirizzo di casa", 'chi-sei': 'mid: Manca il CV',
      avvisi: ': Spenti', ai: ": L'AI di questo computer",
    });
  });

  it('is amber for what is missing and red for what fails', () => {
    assert.equal(lines(profile({ tracks: [] })).cerca, 'mid: Nessuna ricerca');
    assert.equal(lines(profile({ home: { address: 'Via Prova 1, Paese' } })).dove, 'bad: Indirizzo di casa non trovato');
    assert.equal(lines(profile({ notify: { telegram: true, minScore: 60 } }), { telegram: false }).avvisi, 'mid: Telegram non collegato');
    assert.equal(lines(profile(), { noAi: true }).ai, "mid: Manca l'AI");
  });

  it('counts what is searched and left out, of every kind', () => {
    const tracks = [{ id: 'a', label: 'Ufficio', priority: 1, queries: ['impiegato/a', 'segretario/a'] }, { id: 'b', label: 'Negozi', priority: 2, queries: ['commesso/a'] }];
    const l = lines(profile({
      tracks, cvFiles: ['a.pdf', 'b.pdf'],
      exclude: { keywords: ['porta a porta'], titleMustHave: ['impieg*'], titleWords: ['senior'], languages: ['en'] },
    } as Partial<Profile>), { cloud: 'anthropic' });
    assert.equal(l.cerca, 'good: 3 ricerche');
    assert.equal(l.escludi, ': 3 parole, 1 lingua');
    assert.equal(l['chi-sei'], 'good: 2 CV caricati');
    assert.equal(l.ai, ': Claude, su internet');
    assert.equal(lines(profile({ travel: { modes: [], remoteOnly: true } } as Partial<Profile>)).dove, 'good: Solo da remoto');
  });

  it('says nothing the server has not told yet, and first of all the edits not saved', () => {
    const waiting = lines(profile(), { cloud: undefined, telegram: undefined });
    assert.equal(waiting.avvisi, null);
    assert.equal(waiting.ai, null);
    assert.equal(waiting['chi-sei'], 'mid: Manca il CV');
    const edited = lines(profile(), { edited: ['chi-sei', 'avvisi'] });
    assert.equal(edited['chi-sei'], 'mid: Modifiche non salvate');
    assert.equal(edited.avvisi, 'mid: Modifiche non salvate');
    assert.equal(edited.cerca, 'good: 1 ricerca');
  });
});

describe('edits not saved yet', () => {
  it('mark the parts that hold them, and none when there are none', () => {
    const saved = profile();
    assert.deepEqual(editedTabs(saved, saved), []);
    assert.deepEqual(editedTabs({ ...saved, birthYear: 1990, notify: { ...saved.notify, minScore: 70 } }, saved), ['chi-sei', 'avvisi']);
    // Every field the form saves: one missing here would leave its part looking saved
    const each: Record<ProfileTab, Partial<Record<keyof Profile, unknown>>> = {
      cerca: { tracks: [], shiftsOk: true, minNetMonthly: 1300, notes: 'Altro' },
      escludi: { exclude: { keywords: [] } },
      dove: { home: { address: 'Via Prova 1' }, location: { ...saved.location, radiusKm: 30 }, travel: { modes: ['bus'] }, commute: { maxMinutes: 40 } },
      'chi-sei': { name: 'Alex', birthYear: 1990, naspi: true, has: ['auto'] },
      avvisi: { notify: { ...saved.notify, minScore: 70 } },
      ai: {},
    };
    for (const [tab, fields] of Object.entries(each)) {
      for (const [field, value] of Object.entries(fields)) assert.deepEqual(editedTabs({ ...saved, [field]: value } as Profile, saved), [tab], field);
    }
    // How often the AI learns saves on its own (#248): never an edit waiting for «Salva»
    assert.deepEqual(editedTabs({ ...saved, relearnEvery: 0 }, saved), []);
  });

  it('mark the part of a card that saves on its own: «Correggi» in what the AI learned, the CV made here', () => {
    const saved = profile();
    assert.deepEqual(editedTabs(saved, saved, ['gusti']), ['ai']);
    assert.deepEqual(editedTabs({ ...saved, notes: 'Altro' }, saved, ['gusti', 'il-tuo-cv']), ['cerca', 'chi-sei', 'ai']);
  });

  it('keep «Salva» in reach over the index too, on a phone with no part open', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { PageIndex } = await import('../src/components/PageIndex.tsx');
    const $ = load(renderToStaticMarkup(createElement(PageIndex<ProfileTab>, {
      label: 'Profilo', hrefOf: profileHash, entries: PROFILE_TABS, shown: undefined, wide: false, known: true, onOpen: () => undefined,
      foot: createElement('div', { className: 'savebar' }), children: null,
    })));
    assert.equal($('.manage > .manage-index').length, 1);
    assert.equal($('.manage > .savebar').length, 1);
  });
});

describe('the page around the parts', () => {
  it('has each part as a step of «Indietro», and asks about unsaved edits only on the way out of Profilo', () => {
    assert.notEqual(pageOf('#profilo/dove'), pageOf('#profilo/ai'));
    assert.notEqual(pageOf('#profilo/dove'), pageOf('#profilo'));
    assert.equal(pageOf('#profilo/nessuno'), pageOf('#profilo'));
    assert.equal(formOf('#profilo/dove'), formOf('#profilo'), 'one form');
    assert.notEqual(formOf('#profilo/dove'), formOf('#annunci'));
    assert.notEqual(formOf('#impostazioni/fonti'), formOf('#impostazioni/telegram'), 'each saves on its own');
  });

  // Read as text, as the page can't be pressed here: without one of these the rest of this file still passes
  it('is wired: «Salva» under the index, a link to a card opens its part, the edits that save on their own are marked', async () => {
    const read = (file: string) => readFile(new URL(`../src/${file}`, import.meta.url), 'utf8');
    const [app, view] = [await read('App.tsx'), await read('profile/ProfileView.tsx')];
    assert.match(view, /<PageIndex [^>]*foot=\{saveBar\}/);
    assert.match(view, /onDirty=\{setCvDirty\}/);
    assert.match(view, /onDirty=\{setTasteDirty\}/);
    assert.match(view, /cvDirty \? \['il-tuo-cv'\]/);
    assert.match(view, /tasteDirty \? \['gusti'\]/);
    assert.match(app, /section && profileTabOf\(section\)\)/);
    assert.match(app, /formOf\(hash\) === formOf\(left\)/);
  });
});

describe('the home address not found', () => {
  const lost = { address: 'Via Prova 1, Paese' };
  const found = { address: 'Via Prova 1, Paese', lat: 45, lon: 9, found: 'Via Prova, Paese' };

  it('is said in the save message too, which shows on any part', () => {
    assert.equal(homeSaveNote(lost, 'Indirizzo non trovato: controlla il CAP'), 'Casa (in «Dove»): Indirizzo non trovato: controlla il CAP.');
    assert.match(homeSaveNote(lost) ?? '', /^Casa \(in «Dove»\): Indirizzo non trovato/);
    assert.equal(homeSaveNote(found), null);
    assert.equal(homeSaveNote(undefined), null);
  });
});

describe('links into Profilo', () => {
  it('open the part holding the card they name', () => {
    assert.equal(profileTabOf('curriculum'), 'chi-sei');
    assert.equal(profileTabOf('elimina'), 'chi-sei');
    assert.equal(profileTabOf('dove'), 'dove');
    assert.equal(profileTabOf('zone'), 'dove');
    assert.equal(profileTabOf('spostamenti'), 'dove');
    assert.equal(profileTabOf('persona'), 'chi-sei');
    assert.equal(profileTabOf('escludi'), 'escludi');
    assert.equal(profileTabOf('avvisi'), 'avvisi');
    assert.equal(profileTabOf('gusti'), 'ai');
    // «Usa un'AI su internet» (Annunci, «Primi passi») still links to the old «Avanzate»: now in «AI e voti»
    assert.equal(profileTabOf('avanzate'), 'ai');
    assert.equal(profileTabOf('modello'), undefined, 'a section of Impostazioni');
  });

  it('name a card in a part, from every page and from «Per iniziare»', async () => {
    const { readdir } = await import('node:fs/promises');
    const root = new URL('../src/', import.meta.url);
    const files = (await readdir(root, { recursive: true })).filter((f) => /\.tsx?$/.test(f));
    let links = 0;
    for (const f of files) {
      const text = await readFile(new URL(f, root), 'utf8');
      for (const m of text.matchAll(/tab="profile" section="([a-z-]+)"|tab: 'profile', section: '([a-z-]+)'/g)) {
        links++;
        assert.ok(profileTabOf((m[1] ?? m[2]) as never), `${f}: ${m[0]}`);
      }
    }
    assert.ok(links >= 8);
  });

  it('start again from the index after the profile changed, the first profile keeping the address\'s part', () => {
    assert.equal(profileTabAfter(undefined, 'p1', 'dove'), 'dove', 'loaded from #profilo/dove');
    assert.equal(profileTabAfter('p1', 'p1', 'ai'), 'ai');
    assert.equal(profileTabAfter('p1', 'p2', 'ai'), undefined, 'a new profile, or another picked');
    assert.equal(profileTabAfter('p1', undefined, 'chi-sei'), undefined, 'the last profile deleted');
  });

  it('keep the part in the address, so a reload, a bookmark or a link opens it', () => {
    for (const t of PROFILE_TABS) {
      assert.equal(profileTabFromHash(profileHash(t.id)), t.id);
      assert.equal(tabFromHash(profileHash(t.id)), 'profile');
    }
    assert.equal(profileHash('dove'), '#profilo/dove');
    assert.equal(profileHash(), hashOf('profile'));
    assert.equal(profileTabFromHash(hashOf('profile')), undefined, 'Profilo alone: its index');
    assert.equal(profileTabFromHash('#profilo/nessuno'), undefined);
    assert.equal(profileTabFromHash('#impostazioni/dove'), undefined);
    assert.equal(tabFromHash('#impostazioni/dove'), 'settings');
    assert.equal(tabFromHash('#profili/dove'), 'jobs');
  });
});
