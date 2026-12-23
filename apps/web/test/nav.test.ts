import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { FunctionComponent } from 'react';
import {
  archiveFromHash, hashOf, isManage, jobFromHash, listFromHash, listHash, LISTS, pageOf, postingHash, stripTarget, stripTargetName, subjectFromHash, subjectHash,
  tabFromHash, troubleOf, type Trouble,
} from '../src/lib/nav.ts';
import { settingsIndex } from '../src/lib/sections.ts';
import { ARCHIVE_BUCKETS } from '../../../shared/rules.ts';
import type { NavCounts, NavPage } from '../src/components/SectionNav.tsx';
import type { AiState } from '../../../shared/activity.ts';
import type { StepId } from '../src/lib/onboarding.ts';

// The web UI's header: which page each address opens, the mark on the gear, and the links rendered to HTML
// (tsx-loader.ts)
register('./tsx-loader.ts', import.meta.url);

const trouble = (ai: AiState, sourcesOn: boolean, more: { screenshot?: boolean; inBox?: StepId[] } = {}) =>
  troubleOf({ ai, sourcesOn, ...more });

describe('pages and addresses', () => {
  it('keeps the address of every page, so bookmarks and links still open it', () => {
    assert.equal(tabFromHash('#annunci'), 'jobs');
    assert.equal(tabFromHash('#profilo'), 'profile');
    assert.equal(tabFromHash('#impostazioni'), 'settings');
    assert.equal(tabFromHash('#stato'), 'status');
    for (const tab of ['jobs', 'profile', 'settings', 'status'] as const) assert.equal(tabFromHash(hashOf(tab)), tab);
  });

  it('opens Annunci for no address or an unknown one', () => {
    assert.equal(tabFromHash(''), 'jobs');
    assert.equal(tabFromHash('#gestione'), 'jobs');
    assert.equal(tabFromHash('#Stato'), 'jobs');
  });

  it('puts Impostazioni and Stato behind the gear, and only them', () => {
    assert.deepEqual((['jobs', 'profile', 'settings', 'status'] as const).filter(isManage), ['settings', 'status']);
  });

  it('gives each list an address of its own, on the page of the postings (#305)', () => {
    assert.deepEqual(LISTS.map((l) => l.hash), ['#annunci', '#salvati', '#candidature', '#archivio']);
    for (const { id, hash } of LISTS) {
      assert.equal(listHash(id), hash);
      assert.equal(listFromHash(hash), id);
      assert.equal(tabFromHash(hash), 'jobs');
    }
    assert.equal(listFromHash(''), 'inbox');
    assert.equal(listFromHash('#profilo'), 'inbox');
  });

  it('keeps the open posting in the address of its list, whatever its id is made of (#313)', () => {
    const id = 'manual:https://example.com/a/b?x=1#c';
    for (const { id: list, hash } of LISTS) {
      const address = listHash(list, id);
      assert.equal(listFromHash(address), list);
      assert.equal(jobFromHash(address), id);
      assert.equal(pageOf(address), hash, 'one page: another posting is not a step out of it');
    }
    assert.equal(jobFromHash('#annunci'), null);
    assert.equal(jobFromHash('#profilo/dove'), null);
    assert.equal(jobFromHash('#annunci/%E0%A4%A'), null, 'cut or mistyped');
  });

  it('says which of the archive\'s lists is open, so a link finds a posting where it is now (#313)', () => {
    for (const bucket of ARCHIVE_BUCKETS) {
      const list = listHash('archive', null, bucket), posting = postingHash(bucket, 'freehire:abc');
      for (const hash of [list, posting]) {
        assert.equal(archiveFromHash(hash), bucket);
        assert.equal(listFromHash(hash), 'archive');
        assert.equal(pageOf(hash), '#archivio', 'one page');
      }
      assert.equal(jobFromHash(list), null);
      assert.equal(jobFromHash(posting), 'freehire:abc');
    }
    assert.equal(listHash('archive', null, 'expired'), '#archivio/scaduti');
    assert.equal(postingHash('saved', 'freehire:abc'), '#salvati/freehire%3Aabc');
    for (const hash of ['#archivio', '#archivio/freehire%3Aabc', '#salvati/scaduti']) assert.equal(archiveFromHash(hash), undefined);
    assert.equal(listHash('saved', null, 'expired'), '#salvati', 'the archive alone has lists of its own');
  });

  it('gives each subject of Impostazioni an address of its own, none to its index (#305)', () => {
    for (const { id } of settingsIndex(true, true)) {
      assert.equal(subjectFromHash(subjectHash(id)), id);
      assert.equal(tabFromHash(subjectHash(id)), 'settings');
    }
    assert.equal(subjectHash('fonti'), '#impostazioni/fonti');
    assert.equal(subjectHash(), '#impostazioni');
    assert.equal(subjectFromHash('#impostazioni'), undefined);
    assert.equal(subjectFromHash('#profilo/dove'), undefined);
  });
});

describe('the mark on the gear', () => {
  it('is no longer for problems or the AI out of reach: the bell tells them (#262)', () => {
    assert.equal(trouble('ready', true), null);
    assert.equal(trouble('working', true), null);
    assert.equal(trouble('down', true), null);
  });

  it('is a step to take for the AI to install or every source off', () => {
    assert.equal(trouble('setup', true), 'setup');
    assert.equal(trouble('ready', false), 'nosource');
    assert.equal(trouble('setup', false), 'setup');
    assert.equal(trouble('down', false), 'nosource');
  });

  it('stays off for the AI or the sources while «Primi passi» shows that very step open: one alarm for one problem (#248)', () => {
    assert.equal(trouble('setup', false, { inBox: ['cv', 'model', 'source'] }), null);
    assert.equal(trouble('setup', true, { inBox: ['model'] }), null);
  });

  it('still says what the box doesn\'t: the AI for another profile while this one is on the internet, or the sources', () => {
    // The profile on screen uses Claude and lacks its CV; another one waits for the AI here
    assert.equal(trouble('setup', true, { inBox: ['cv'] }), 'setup');
    // The AI's step open, the sources off and their step not in the box (a member's box has none)
    assert.equal(trouble('setup', false, { inBox: ['model'] }), 'nosource');
    assert.equal(trouble('ready', false, { inBox: ['cv'] }), 'nosource');
  });

  it('never shows in the screenshot view (the demo has no AI server)', () => {
    assert.equal(trouble('setup', false, { screenshot: true }), null);
  });
});

describe('where a click on the strip under the header goes', () => {
  it('opens the guide\'s AI screen while «Primi passi» asks for the AI, Impostazioni → «Modello AI» otherwise', () => {
    assert.deepEqual(stripTarget('setup', true), { guide: 'model' });
    assert.deepEqual(stripTarget('setup', false), { tab: 'settings', section: 'modello' });
    assert.equal(stripTargetName(stripTarget('setup', true)), 'Primi passi');
    assert.equal(stripTargetName(stripTarget('setup', false)), 'Impostazioni');
  });

  it('opens the sources when all are off, as the box does, and Stato for the rest', () => {
    assert.deepEqual(stripTarget('nosource', true), { tab: 'settings', section: 'fonti' });
    assert.deepEqual(stripTarget('queue', false), { tab: 'status' });
    assert.equal(stripTargetName(stripTarget('queue', false)), 'Stato');
  });
});

describe('the header\'s links, for the keyboard and screen readers', () => {
  async function render(name: 'MainNav' | 'ManageLink', props: object) {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const nav = await import('../src/components/SectionNav.tsx');
    return load(renderToStaticMarkup(createElement(nav[name] as FunctionComponent<object>, props)));
  }
  const main = (current: NavPage | null, counts?: NavCounts) => render('MainNav', { current, counts, onOpen: () => undefined });
  const gear = (current: boolean, trouble: Trouble | null) => render('ManageLink', { current, trouble, onOpen: () => undefined });
  const words = (text: string) => text.replace(/\s+/g, ' ').trim();

  it('are the four lists and Profilo, each a real link, the one on screen marked', async () => {
    const $ = await main('saved', { inbox: 12, saved: 3, applied: 4, due: 0 });
    assert.equal($('nav').attr('aria-label'), 'Sezioni');
    assert.deepEqual($('nav a').map((_, a) => `${$(a).attr('href')} ${words($(a).text())}`).get(),
      ['#annunci Da vedere 12', '#salvati Salvati 3', '#candidature Candidature 4', '#archivio Archivio', '#profilo Profilo']);
    assert.deepEqual($('[aria-current="page"]').map((_, a) => $(a).attr('href')).get(), ['#salvati']);
    // Behind the gear, or in the form of a new profile: none of them
    assert.equal((await main(null))('[aria-current]').length, 0);
  });

  it('show nothing for a number still on its way, and say the applications to follow up in words', async () => {
    const waiting = await main('inbox');
    assert.deepEqual(waiting('.nav-count').map((_, n) => waiting(n).text()).get(), ['', '', '']);
    const $ = await main('inbox', { inbox: 0, saved: 0, applied: 5, due: 2 });
    assert.equal(words($('a[href="#candidature"]').text()), 'Candidature 5, 2 da sollecitare');
    assert.equal($('.due-dot').length, 1);
    assert.equal($('.nav-count.zero').length, 2);
  });

  it('end with the gear, marked while Impostazioni or Stato is open, which says in its name the step to take', async () => {
    const quiet = await gear(false, null);
    assert.equal(quiet('a').attr('href'), '#impostazioni');
    assert.equal(quiet('a').attr('aria-label'), 'Impostazioni');
    assert.equal(quiet('a').attr('aria-current'), undefined);
    const $ = await gear(true, 'nosource');
    assert.equal($('a').attr('aria-label'), 'Impostazioni: Nessuna fonte accesa');
    assert.equal($('a').attr('title'), 'Impostazioni: Nessuna fonte accesa');
    assert.equal($('a').attr('aria-current'), 'true');
  });
});
