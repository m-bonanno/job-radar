import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import {
  hashOf, isManage, manageTarget, tabFromHash, troubleOf, troubleTone, type ManageTab, type Tab, type Trouble,
} from '../src/lib/nav.ts';

// The web UI's header: which page each address opens, «Gestione» (Impostazioni and Stato) and its dot, and
// the two rows of tabs rendered to HTML (tsx-loader.ts)
register('./tsx-loader.ts', import.meta.url);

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

  it('puts Impostazioni and Stato behind «Gestione», and only them', () => {
    assert.deepEqual((['jobs', 'profile', 'settings', 'status'] as const).filter(isManage), ['settings', 'status']);
  });
});

describe('the dot on «Gestione»', () => {
  it('is red when the AI is unreachable or Stato lists a problem, the AI first', () => {
    assert.equal(troubleOf('ready', 0, true, false), null);
    assert.equal(troubleOf('working', 0, true, false), null);
    assert.equal(troubleOf('down', 0, true, false), 'ai');
    assert.equal(troubleOf('down', 2, true, false), 'ai');
    assert.equal(troubleOf('ready', 1, true, false), 'problems');
    assert.equal(troubleTone('ai'), 'bad');
    assert.equal(troubleTone('problems'), 'bad');
  });

  it('is amber for a step still to take, the AI to install or every source off, after any real problem', () => {
    assert.equal(troubleOf('setup', 0, true, false), 'setup');
    assert.equal(troubleOf('ready', 0, false, false), 'nosource');
    assert.equal(troubleOf('setup', 0, false, false), 'setup');
    assert.equal(troubleTone('setup'), 'mid');
    assert.equal(troubleTone('nosource'), 'mid');
    assert.equal(troubleOf('setup', 1, false, false), 'problems');
  });

  it('is amber for a newer version to install, after every other trouble (#160)', () => {
    assert.equal(troubleOf('ready', 0, true, false, true), 'update');
    assert.equal(troubleTone('update'), 'mid');
    assert.equal(troubleOf('ready', 0, false, false, true), 'nosource');
    assert.equal(troubleOf('ready', 1, true, false, true), 'problems');
    assert.equal(troubleOf('ready', 0, true, true, true), null);
  });

  it('never shows in the screenshot view (the demo has no AI server)', () => {
    assert.equal(troubleOf('down', 3, true, true), null);
    assert.equal(troubleOf('setup', 0, false, true), null);
  });
});

describe('where «Gestione» opens', () => {
  it('opens Stato while the red dot is on, wherever the person was last', () => {
    assert.deepEqual(manageTarget('ai', 'settings'), { tab: 'status' });
    assert.deepEqual(manageTarget('problems', undefined), { tab: 'status' });
  });

  it('opens Impostazioni where a step is taken: «Modello AI» for the AI to install, the sources when all are off', () => {
    assert.deepEqual(manageTarget('setup', 'status'), { tab: 'settings', section: 'modello' });
    assert.deepEqual(manageTarget('nosource', 'status'), { tab: 'settings', section: 'fonti' });
  });

  it('opens Stato\'s «Aggiornamenti» for a newer version', () => {
    assert.deepEqual(manageTarget('update', 'settings'), { tab: 'status', section: 'aggiornamenti' });
  });

  it('otherwise goes back to the page of the two seen last, Impostazioni the first time', () => {
    assert.deepEqual(manageTarget(null, undefined), { tab: 'settings' });
    assert.deepEqual(manageTarget(null, 'status'), { tab: 'status' });
    assert.deepEqual(manageTarget(null, 'settings'), { tab: 'settings' });
  });
});

describe('the tabs, for the keyboard and screen readers', () => {
  type Main = (p: { tab: Tab; trouble: Trouble | null; onOpen: (t: Tab) => void; onManage: () => void }) => null;
  type Manage = (p: { tab: ManageTab; trouble: Trouble | null; onOpen: (t: ManageTab) => void }) => null;

  async function render(tab: Tab, trouble: Trouble | null) {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const path = new URL('../src/components/SectionNav.tsx', import.meta.url).href;
    const { MainNav, ManageNav } = await import(path) as { MainNav: Main; ManageNav: Manage };
    const noop = () => undefined;
    const html = renderToStaticMarkup(createElement(MainNav, { tab, trouble, onOpen: noop, onManage: noop }))
      + (isManage(tab) ? renderToStaticMarkup(createElement(ManageNav, { tab, trouble, onOpen: noop })) : '');
    const $ = load(html);
    // Each row of tabs: its name, and each button's name (without what aria-hidden hides) and aria-current
    return $('nav').toArray().map((nav) => ({
      label: $(nav).attr('aria-label'),
      tabs: $(nav).find('button').toArray().map((b) => {
        const button = $(b).clone();
        button.find('[aria-hidden="true"]').remove();
        return { name: button.text(), current: button.attr('aria-current') ?? null };
      }),
    }));
  }

  it('shows the job seeker two tabs and «Gestione», which is named by its word even where only the gear shows', async () => {
    assert.deepEqual(await render('jobs', null), [{
      label: 'Sezioni',
      tabs: [{ name: 'Annunci', current: 'page' }, { name: 'Profilo', current: null }, { name: 'Gestione', current: null }],
    }]);
  });

  it('marks «Gestione» current on its pages, and the page itself in its own row', async () => {
    assert.deepEqual(await render('settings', null), [
      { label: 'Sezioni', tabs: [{ name: 'Annunci', current: null }, { name: 'Profilo', current: null }, { name: 'Gestione', current: 'true' }] },
      { label: 'Gestione', tabs: [{ name: 'Impostazioni', current: 'page' }, { name: 'Stato', current: null }] },
    ]);
  });

  it('says the problem with the names of «Gestione» and of Stato, where the dot is', async () => {
    const [main, manage] = await render('status', 'problems');
    assert.equal(main!.tabs[2]!.name, 'Gestione: Qualcosa non funziona');
    assert.deepEqual(manage!.tabs, [
      { name: 'Impostazioni', current: null },
      { name: 'Stato: Qualcosa non funziona', current: 'page' },
    ]);
    const [jobs] = await render('jobs', 'ai');
    assert.equal(jobs!.tabs[2]!.name, 'Gestione: AI non raggiungibile');
  });

  it('puts the dot of the AI to install on Impostazioni, where it is installed', async () => {
    const [main, manage] = await render('status', 'setup');
    assert.equal(main!.tabs[2]!.name, 'Gestione: AI da installare');
    assert.deepEqual(manage!.tabs, [
      { name: 'Impostazioni: AI da installare', current: null },
      { name: 'Stato', current: 'page' },
    ]);
  });
});
