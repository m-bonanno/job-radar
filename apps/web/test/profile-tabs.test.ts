import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { hashOf, tabFromHash } from '../src/lib/nav.ts';
import { homeSaveNote } from '../src/lib/firstSteps.ts';
import {
  editedTabs, FIRST_PROFILE_TAB, PROFILE_TABS, profileHash, profileTabAfter, profileTabFromHash, profileTabOf, tabProblems,
  type ProfileTab,
} from '../src/lib/profileTabs.ts';
import type { Profile } from '../../../shared/types.ts';

// Profilo's tabs (lib/profileTabs.ts, ProfileTabs.tsx): every section in one tab, links that open the right one,
// and one form under all of them, rendered to HTML (tsx-loader.ts). Invented data only.
register('./tsx-loader.ts', import.meta.url);

const profile = (p: Partial<Profile> = {}): Profile => ({
  id: 'p1', name: 'Alex Prova',
  location: { label: 'Paese', searchWhere: 'Paese', radiusKm: 20, allowedPlaces: ['Paese'], allowRemote: false },
  tracks: [{ id: 'lavoro-1', label: 'Ufficio', priority: 1, queries: ['impiegato/a'] }],
  hours: [], shiftsOk: false, exclude: { keywords: ['provvigion*'] }, languages: '', notes: 'Note di prova',
  cvFiles: [], notify: { telegram: false, minScore: 60 }, ...p,
}) as Profile;

async function render(tab: ProfileTab) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { ProfileView } = await import('../src/profile/ProfileView.tsx');
  const none = () => undefined;
  return load(renderToStaticMarkup(createElement(ProfileView, {
    profile: profile(), telegramConfigured: false, telegramToken: false, seenPlaces: [], exclusionCounts: {}, languageExclusions: {}, goodTitles: [],
    onSaved: none, onDeleted: none, go: none, tasteVersion: 0, manage: true, tab, onTab: none,
  })));
}

describe('the tabs of Profilo', () => {
  it('put every section of the profile in exactly one tab', async () => {
    const parts = PROFILE_TABS.flatMap((t) => t.parts);
    assert.equal(new Set(parts).size, parts.length, 'a section in two tabs');
    assert.ok(PROFILE_TABS.length >= 4 && PROFILE_TABS.length <= 6);
    // Every section the page renders sits in one panel, the one of its tab
    const $ = await render(FIRST_PROFILE_TAB);
    const sections = $('.page .section').toArray();
    assert.equal(sections.length, parts.length);
    for (const s of sections) assert.equal($(s).parents('.profile-panel').length, 1, $(s).find('h2').first().text());
    for (const t of PROFILE_TABS) {
      for (const part of t.parts) assert.equal($(`#${part}`).closest('.profile-panel').attr('data-tab'), t.id, part);
    }
  });

  it('use the row of the lists of Annunci, its first tab chosen by default', async () => {
    const $ = await render(FIRST_PROFILE_TAB);
    const nav = $('nav.tabs.profile-tabs');
    assert.equal(nav.attr('aria-label'), 'Parti del profilo');
    assert.deepEqual(nav.find('button.tab').toArray().map((b) => $(b).text()), PROFILE_TABS.map((t) => t.label));
    assert.deepEqual(nav.find('button[aria-pressed="true"]').toArray().map((b) => $(b).text()), ['Cosa cerchi']);
  });

  it('keep the whole form under them: every panel mounted with its fields, only the chosen one shown', async () => {
    const $ = await render('ai');
    const panels = $('.profile-panel');
    assert.deepEqual(panels.toArray().map((p) => $(p).attr('data-tab')), PROFILE_TABS.map((t) => t.id));
    assert.deepEqual(panels.not('[hidden]').toArray().map((p) => $(p).attr('data-tab')), ['ai']);
    // What was typed in another tab is still there (one draft, the fields not unmounted)
    assert.equal($('[data-tab="cerca"] textarea').text(), 'Note di prova');
    assert.equal($('[data-tab="cerca"] .track-label input').attr('value'), 'Ufficio');
    assert.equal($('[data-tab="chi-sei"] input[aria-label="Anno di nascita"]').length, 1);
    // The name is in «Chi sei» with the rest about the person (#248); nothing above the tabs
    assert.equal($('[data-tab="chi-sei"] #persona input[autocomplete="given-name"]').attr('value'), 'Alex Prova');
    assert.equal($('.page').children().first().is('nav.profile-tabs'), true);
    // No edits, nothing just saved: no bar at the bottom (it shows on every tab when there is something to say)
    assert.equal($('.savebar').length, 0);
  });
});

describe('edits not saved yet', () => {
  it('mark the tabs that hold them, and none when there are none', () => {
    const saved = profile();
    assert.deepEqual(editedTabs(saved, saved), []);
    assert.deepEqual(editedTabs({ ...saved, notes: 'Altro' }, saved), ['cerca']);
    assert.deepEqual(editedTabs({ ...saved, home: { address: 'Via Prova 1' } }, saved), ['dove']);
    assert.deepEqual(editedTabs({ ...saved, birthYear: 1990, notify: { ...saved.notify, minScore: 70 } }, saved), ['chi-sei', 'avvisi']);
    assert.deepEqual(editedTabs({ ...saved, name: 'Alex' }, saved), ['chi-sei'], 'the name, now in «Chi sei»');
    // How often the AI learns saves on its own (#248): never an edit waiting for «Salva»
    assert.deepEqual(editedTabs({ ...saved, relearnEvery: 0 }, saved), []);
  });

  it('mark «AI e voti» for «Correggi» in what the AI learned, which saves on its own', () => {
    const saved = profile();
    assert.deepEqual(editedTabs(saved, saved, ['gusti']), ['ai']);
    assert.deepEqual(editedTabs({ ...saved, notes: 'Altro' }, saved, ['gusti']), ['cerca', 'ai']);
  });

  it('show a dot on those tabs, named for screen readers', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { ProfileTabs } = await import('../src/profile/ProfileTabs.tsx');
    const $ = load(renderToStaticMarkup(createElement(ProfileTabs, { tab: 'cerca', onTab: () => undefined, edited: ['dove'] })));
    const names = $('button.tab').toArray().map((b) => $(b).text());
    assert.deepEqual(names.slice(0, 2), ['Cosa cerchi', 'Dove: modifiche non salvate']);
    assert.equal($('.dot').length, 1);
  });
});

describe('the home address not found', () => {
  const lost = { address: 'Via Prova 1, Paese' };
  const found = { address: 'Via Prova 1, Paese', lat: 45, lon: 9, found: 'Via Prova, Paese' };

  it('is marked on «Dove», whatever tab is open', async () => {
    assert.deepEqual(tabProblems(profile({ home: lost })), [{ tab: 'dove', text: 'indirizzo di casa non trovato' }]);
    assert.deepEqual(tabProblems(profile({ home: found })), []);
    assert.deepEqual(tabProblems(profile()), []);
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { ProfileTabs } = await import('../src/profile/ProfileTabs.tsx');
    const $ = load(renderToStaticMarkup(createElement(ProfileTabs, {
      tab: 'avvisi', onTab: () => undefined, problems: tabProblems(profile({ home: lost })),
    })));
    assert.equal($('button.tab').eq(1).text(), 'Dove: indirizzo di casa non trovato');
    assert.equal($('.dot.bad').length, 1);
  });

  it('is said in the save message too, which shows on any tab', () => {
    assert.equal(homeSaveNote(lost, 'Indirizzo non trovato: controlla il CAP'), 'Casa (in «Dove»): Indirizzo non trovato: controlla il CAP.');
    assert.match(homeSaveNote(lost) ?? '', /^Casa \(in «Dove»\): Indirizzo non trovato/);
    assert.equal(homeSaveNote(found), null);
    assert.equal(homeSaveNote(undefined), null);
  });
});

describe('links into Profilo', () => {
  it('open the tab holding the section they name', () => {
    assert.equal(profileTabOf('curriculum'), 'chi-sei');
    assert.equal(profileTabOf('elimina'), 'chi-sei');
    assert.equal(profileTabOf('dove'), 'dove');
    assert.equal(profileTabOf('zone'), 'dove');
    assert.equal(profileTabOf('spostamenti'), 'dove');
    assert.equal(profileTabOf('persona'), 'chi-sei');
    assert.equal(profileTabOf('escludi'), 'cerca');
    assert.equal(profileTabOf('avvisi'), 'avvisi');
    assert.equal(profileTabOf('gusti'), 'ai');
    // «Usa un'AI su internet» (Annunci, «Primi passi») still links to the old «Avanzate»: now in «AI e voti»
    assert.equal(profileTabOf('avanzate'), 'ai');
    assert.equal(profileTabOf('modello'), undefined, 'a section of Impostazioni');
  });

  it('name a section in a tab, from every page and from «Per iniziare»', async () => {
    const { readdir } = await import('node:fs/promises');
    const root = new URL('../src/', import.meta.url);
    const files = (await readdir(root, { recursive: true })).filter((f) => /\.tsx?$/.test(f));
    let links = 0;
    for (const f of files) {
      const text = await readFile(new URL(f, root), 'utf8');
      for (const m of text.matchAll(/go\('profile', '([a-z-]+)'\)|tab: 'profile', section: '([a-z-]+)'/g)) {
        links++;
        assert.ok(profileTabOf((m[1] ?? m[2]) as never), `${f}: ${m[0]}`);
      }
    }
    assert.ok(links >= 8);
  });

  it('start again from the first tab after the profile changed, the first profile keeping the address\'s', () => {
    assert.equal(profileTabAfter(undefined, 'p1', 'dove'), 'dove', 'loaded from #profilo/dove');
    assert.equal(profileTabAfter('p1', 'p1', 'ai'), 'ai');
    assert.equal(profileTabAfter('p1', 'p2', 'ai'), FIRST_PROFILE_TAB, 'a new profile, or another picked');
    assert.equal(profileTabAfter('p1', undefined, 'chi-sei'), FIRST_PROFILE_TAB, 'the last profile deleted');
  });

  it('keep the tab in the address, so a reload, a bookmark or a link opens it', () => {
    for (const t of PROFILE_TABS) {
      assert.equal(profileTabFromHash(profileHash(t.id)), t.id);
      assert.equal(tabFromHash(profileHash(t.id)), 'profile');
    }
    assert.equal(profileHash('dove'), '#profilo/dove');
    assert.equal(profileTabFromHash(hashOf('profile')), undefined, 'Profilo without a tab: the one seen last');
    assert.equal(profileTabFromHash('#profilo/nessuno'), undefined);
    assert.equal(profileTabFromHash('#impostazioni/dove'), undefined);
    assert.equal(tabFromHash('#impostazioni/dove'), 'settings');
    assert.equal(tabFromHash('#profili/dove'), 'jobs');
  });
});
